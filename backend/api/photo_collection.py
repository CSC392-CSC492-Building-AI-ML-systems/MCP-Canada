"""Provider clients for metadata-only Toronto photo collection."""
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import http.client
import json
import os
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

COMMONS = "https://commons.wikimedia.org/w/api.php"
OPENVERSE = "https://api.openverse.org/v1"
FLICKR = "https://www.flickr.com/services/rest/"
AGENT = "TorontoHistoricalPhotoCatalog/2.0 (https://github.com/CSC392-CSC492-Building-AI-ML-systems; metadata research)"


def retry_delay(value):
    if not value:
        return 0
    if value.isdecimal():
        return int(value)
    try:
        return max(0, (parsedate_to_datetime(value) - datetime.now(timezone.utc)).total_seconds())
    except (TypeError, ValueError):
        return 0


class Deferred(Exception):
    def __init__(self, message, delay):
        super().__init__(message)
        self.delay = delay


class MetadataClient:
    def __init__(self, interval=1.5):
        self.interval = interval
        self.next_request = {}
        self.retries = 0
        self.openverse_token = None
        self.openverse_expiry = 0

    def request(self, provider, url, params=None, post=None, headers=None):
        if params:
            url += "?" + urlencode(params)
        request = Request(url, data=post, headers={"User-Agent": AGENT, "Accept": "application/json", **(headers or {})})
        for attempt in range(3):
            sleep(max(0, self.next_request.get(provider, 0) - monotonic()))
            self.next_request[provider] = monotonic() + self.interval
            try:
                with urlopen(request, timeout=20) as response:
                    return json.load(response)
            except HTTPError as error:
                if error.code not in (429, 500, 502, 503, 504):
                    raise
                delay = max(2 ** (attempt + 1), retry_delay(error.headers.get("Retry-After")))
                if delay > 15 or attempt == 2:
                    raise Deferred(f"HTTP {error.code}", delay) from error
            except (URLError, TimeoutError) as error:
                delay = 2 ** (attempt + 1)
                if attempt == 2:
                    raise Deferred(str(error), delay) from error
            self.retries += 1
            self.next_request[provider] = max(self.next_request[provider], monotonic() + delay)

    def commons(self, **params):
        data = self.request("commons", COMMONS, {"action": "query", "format": "json", "formatversion": 2, **params})
        if "error" in data:
            code = data["error"].get("code", "Commons API error")
            if code in ("cirrussearch-too-busy-error", "maxlag", "ratelimited"):
                raise Deferred(code, 60)
            raise ValueError(code)
        return data

    def openverse(self, query, page):
        client_id = os.environ.get("OPENVERSE_CLIENT_ID")
        secret = os.environ.get("OPENVERSE_CLIENT_SECRET")
        if bool(client_id) != bool(secret):
            raise ValueError("Set both OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET.")
        params = {"q": query, "page": page, "page_size": 20, "license": "by,by-sa,cc0,pdm"}
        for attempt in range(2):
            if client_id and monotonic() >= self.openverse_expiry:
                token = self.request("openverse", f"{OPENVERSE}/auth_tokens/token/",
                                     post=urlencode({"grant_type": "client_credentials", "client_id": client_id,
                                                     "client_secret": secret}).encode())
                self.openverse_token = token["access_token"]
                self.openverse_expiry = monotonic() + max(1, int(token.get("expires_in", 300)) - 30)
            headers = {"Authorization": f"Bearer {self.openverse_token}"} if self.openverse_token else {}
            try:
                return self.request("openverse", f"{OPENVERSE}/images/", params, headers=headers)
            except HTTPError as error:
                if error.code != 401 or not client_id or attempt:
                    raise
                self.openverse_expiry = 0

    def flickr(self, method, **params):
        key = os.environ.get("FLICKR_API_KEY")
        if not key:
            raise ValueError("FLICKR_API_KEY is not configured.")
        data = self.request("flickr", FLICKR, {"method": method, "api_key": key,
                                             "format": "json", "nojsoncallback": 1, **params})
        if data.get("stat") != "ok":
            raise ValueError(f"Flickr API error {data.get('code', 'unknown')}")
        return data


def image_status(url, allowed_hosts, image_types):
    """Return a verification outcome from headers. Never consume an image body."""
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    if parsed.scheme != "https" or parsed.username or parsed.port or not (
        host in allowed_hosts or host == "live.staticflickr.com" or host.endswith(".staticflickr.com")
    ):
        return "rejected", "unapproved media host", 0
    path = parsed.path or "/"
    if parsed.query:
        path += f"?{parsed.query}"
    for method in ("HEAD", "GET"):
        conn = http.client.HTTPSConnection(host, timeout=8)
        try:
            headers = {"User-Agent": AGENT}
            if host.endswith(".wikimedia.org"):
                headers["Referer"] = "https://commons.wikimedia.org/"
            if method == "GET":
                headers["Range"] = "bytes=0-0"
            conn.request(method, path, headers=headers)
            response = conn.getresponse()
            status = response.status
            content = response.getheader("Content-Type", "").split(";", 1)[0]
            if status in (200, 206) and content in image_types:
                return "verified", f"{method} {status}", 0
            if status in (404, 410):
                if method == "GET":
                    return "rejected", f"HTTP {status}", 0
                continue
            if status == 429 or status >= 500:
                return "temporary", f"HTTP {status}", retry_delay(response.getheader("Retry-After"))
            if method == "GET":
                return "temporary", f"{method} {status} {content}".strip(), 0
        except (OSError, http.client.HTTPException) as error:
            return "temporary", str(error), 0
        finally:
            conn.close()
