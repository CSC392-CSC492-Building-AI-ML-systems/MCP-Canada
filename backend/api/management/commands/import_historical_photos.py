"""Collect and verify photo metadata without reading image bodies."""
import calendar
from collections import Counter
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from html import unescape
import http.client
import json
import os
from pathlib import Path
import re
from time import sleep
from urllib.parse import unquote, urlencode, urlsplit, urlunsplit
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from django.core.exceptions import ValidationError

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from api.historical_photos import EXCLUDED_PHOTO_IDS, FIRST_DATE, LAST_DATE, TORONTO_EXTENT
from api.models import Geography, HistoricalPhoto, Place
from api.photo_context import photo_context
from api.photo_geolocation import resolve_commons_locations, resolve_local_address, street_name

API = "https://commons.wikimedia.org/w/api.php"
AGENT = "MCP-Canada-Toronto-Photo-Catalog/1.0 (metadata research)"
SEED = Path(__file__).resolve().parents[2] / "data" / "toronto_historical_photos.json"
MEDIA_HOSTS = {
    "upload.wikimedia.org", "thumb.wikimedia.org",
    "storage.googleapis.com",
    "digitalarchive.tpl.ca", "iiif.library.utoronto.ca", "cdn.kartaview.org",
}
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
COMMONS_LICENCE = re.compile(r"CC BY(?:-SA)? [1-4]\.\d|CC ?0(?: 1\.0)?|Public domain", re.I)
PLACE_TERMS = (
    "street", "streetscape", "avenue", "intersection", "building", "skyline",
    "park", "square", "bridge", "neighbourhood", "station", "church",
    "library", "school", "waterfront", "market", "city hall", "landmark",
)
PLACE_SUBJECT = re.compile(
    r"\b(?:" + "|".join(map(re.escape, PLACE_TERMS)) +
    r"|downtown|tower|gardens|exterior|facade|façade)\b|\b(?:st|ave)(?=\.)", re.I,
)
OFF_TOPIC_TITLE = re.compile(
    r"\b(?:anime north|comicon|fan expo|furnal equinox|cosplay|portrait|aircraft|"
    r"driver training|rhino|flamingo|raptorsvsonics|aerial|satellite)\b", re.I,
)


def depicts_place(photo):
    return not OFF_TOPIC_TITLE.search(photo["title"]) and bool(
        PLACE_SUBJECT.search(f"{photo['title']} {photo['description']}")
    )


CENTRES = (
    (43.648, -79.38), (43.654, -79.40), (43.663, -79.37), (43.681, -79.41),
    (43.665, -79.44), (43.639, -79.44), (43.72, -79.40), (43.755, -79.42),
    (43.698, -79.49), (43.647, -79.53), (43.60, -79.52), (43.73, -79.53),
    (43.756, -79.51), (43.689, -79.34), (43.667, -79.30), (43.715, -79.29),
    (43.75, -79.30), (43.775, -79.26), (43.79, -79.20), (43.78, -79.15),
    (43.68, -79.29), (43.62, -79.38), (43.77, -79.34), (43.81, -79.30),
)
# Retain the previously reviewed records and favour historical scenes over recent uploads.
REVIEWED_COMMONS = (
    "File:Toronto, Ontario, as seen from the CN Tower (2480443617).jpg",
    "File:Toronto Union Station (9841374213).jpg",
)


def clean_html(value):
    value = unescape(re.sub(r"<[^>]+>", " ", value))
    return " ".join(unescape(value).split())


def capture_range(value):
    """Recognize declared capture dates, never upload or digitization timestamps."""
    value = re.sub(r"^Taken on\s+", "", clean_html(value), flags=re.I)
    if interval := re.fullmatch(r"(?:between )?(20\d{2})\s*(?:[-–—]|and|to)\s*(20\d{2})", value, re.I):
        first, last = date(int(interval[1]), 1, 1), date(int(interval[2]), 12, 31)
        return (first, last) if FIRST_DATE <= first <= last <= LAST_DATE else None
    if match := re.fullmatch(r"(\d{4})(?:[-:](\d{2})(?:[-:](\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?)?)?", value):
        year, month, day = (int(part) if part else None for part in match.groups())
        try:
            if day is not None:
                first = last = date(year, month, day)
            elif month is not None:
                first = date(year, month, 1)
                last = date(year, month, calendar.monthrange(year, month)[1])
            else:
                first, last = date(year, 1, 1), date(year, 12, 31)
        except ValueError:
            return None
    else:
        value = re.sub(r",\s+\d{1,2}:\d{2}(?::\d{2})?$", "", value)
        for fmt in ("%d %B %Y", "%d %b %Y", "%B %d, %Y", "%B %d %Y", "%B %Y", "%b %Y"):
            try:
                first = datetime.strptime(value, fmt).date()
            except ValueError:
                continue
            last = first if "%d" in fmt else first.replace(day=calendar.monthrange(first.year, first.month)[1])
            break
        else:
            return None
    return (first, last) if FIRST_DATE <= first <= last <= LAST_DATE else None


def commons_page(**params):
    query = urlencode({
        "action": "query", "format": "json", "formatversion": 2,
        "prop": "coordinates|imageinfo", "iiprop": "url|extmetadata|mime|sha1",
        "iiurlwidth": 330, **params,
    })
    request = Request(f"{API}?{query}", headers={"User-Agent": AGENT})
    try:
        with urlopen(request, timeout=20) as response:
            data = json.load(response)
    except HTTPError as error:
        retry_after = error.headers.get("Retry-After")
        if error.code != 429 or not retry_after:
            raise
        if retry_after.isdecimal():
            delay = int(retry_after)
        else:
            try:
                delay = (parsedate_to_datetime(retry_after) - datetime.now(timezone.utc)).total_seconds()
            except (TypeError, ValueError):
                raise error
        if delay > 60:
            raise
        sleep(max(1, delay))
        with urlopen(request, timeout=20) as response:
            data = json.load(response)
    if "error" in data:
        raise ValueError(data["error"].get("info", "Commons API error"))
    return data.get("query", {}).get("pages", []), data.get("continue")


def commons_query(**params):
    return commons_page(**params)[0]


def commons_by_year(year, max_pages, offset=0):
    # The category is for discovery. Each candidate still needs its own capture date.
    continuation = {"gsroffset": offset} if offset else {}
    query = f'deepcat:"{year} in Toronto" nearcoord:30km,43.72,-79.38 filetype:bitmap'
    for _ in range(max_pages):
        pages, continuation = commons_page(
            generator="search", gsrnamespace=6, gsrlimit=50,
            gsrsearch=query,
            **continuation,
        )
        yield from pages
        if not continuation:
            break
        sleep(1)


# Category links can reach unrelated places and years. Limit traversal depth and
# select children about Toronto places or events. Every file is independently checked.
SUBCATEGORY = re.compile(r"transport|streetcar|subway|architecture|building|construction|demolition|"
                         r"librar|university|school|park|waterfront|community|culture|festival|event|skyline|month|january|february|march|april|may|june|july|august|september|october|november|december|market|station|hospital", re.I)


def commons_category_tree(max_categories, max_pages, extra_roots=()):
    roots = [f"Toronto in the {decade}s" for decade in (2000, 2010, 2020)]
    roots += [f"{year} in Toronto" for year in range(FIRST_DATE.year, LAST_DATE.year + 1)]
    queue = [(root, 0) for root in (*extra_roots, *roots)]
    visited = set()
    while queue and len(visited) < max_categories:
        category, depth = queue.pop(0)
        if category in visited:
            continue
        visited.add(category)
        continuation = {}
        for _ in range(max_pages):
            pages, continuation = commons_page(
                generator="categorymembers", gcmtitle=f"Category:{category}", gcmnamespace="6|14",
                gcmlimit=50, **continuation,
            )
            for page in pages:
                if page["ns"] == 6:
                    yield page
                elif depth < 2 and SUBCATEGORY.search(page["title"]):
                    queue.append((page["title"].removeprefix("Category:"), depth + 1))
            sleep(0.9)
            if not continuation:
                break


def clean_url(value):
    url = urlsplit(value)
    return urlunsplit((url.scheme, url.netloc, url.path, "", ""))


LIBRARY_LANDMARKS = (
    (re.compile(r"fort[ _-]*york.*librar|librar.*fort[ _-]*york", re.I), "Fort York"),
    (re.compile(r"scarborough[ _-]+civic[ _-]+cent(re|er).*(library|branch)", re.I), "Scarborough Civic Centre"),
)


def library_location(title):
    for pattern, name in LIBRARY_LANDMARKS:
        if pattern.search(title):
            place = Place.objects.filter(category="library", name=name, source__publisher__icontains="Toronto Public Library").select_related("source").first()
            if place:
                return {"lat": float(place.latitude), "lon": float(place.longitude),
                        "source": place.source.url, "name": place.name, "category": "library"}
    return None


@lru_cache(maxsize=1)
def poi_places():
    return list(Place.objects.filter(category__in=("library", "school", "cultural_space")).select_related("source"))


@lru_cache(maxsize=1)
def intersection_index():
    groups = {}
    for stop in Place.objects.filter(category="transit_stop", name__icontains=" at ").select_related("source"):
        streets = re.split(r" at ", stop.name.split(" - ")[0], flags=re.I, maxsplit=1)
        if len(streets) != 2:
            continue
        key = frozenset(map(street_name, streets))
        groups.setdefault(key, []).append(stop)
    return groups


def intersection_location(title):
    pair = re.fullmatch(r"([\w .'-]+) (?:at|and|&) ([\w .'-]+?)(?:, Toronto)?", title, re.I)
    if not pair:
        return None
    keys = tuple(street_name(street) for street in pair.groups())
    if not all(re.search(r"\b(st|ave|rd|dr|blvd|way|quay)\b", key) for key in keys):
        return None
    matches = intersection_index().get(frozenset(keys), [])
    if not matches:
        return None
    stop = matches[0]
    if any(abs(stop.latitude - p.latitude) > Decimal("0.0007")
           or abs(stop.longitude - p.longitude) > Decimal("0.0009") for p in matches):
        return None
    return {"lat": float(stop.latitude), "lon": float(stop.longitude), "source": stop.source.url,
            "precision": "intersection vicinity using a TTC stop", "confidence": "approximate",
            "name": title, "category": "transit_stop"}


@lru_cache(maxsize=1)
def poi_index():
    locations = {}
    ambiguous = set()
    for p in poi_places():
        name = clean_html(p.name).casefold()
        if len(name) < 8 or " " not in name:
            continue
        point = (float(p.latitude), float(p.longitude))
        if name in locations and locations[name][:2] != point:
            ambiguous.add(name)
        locations[name] = (*point, p.source.url, p.name, p.category)
    return {name: value for name, value in locations.items() if name not in ambiguous}


def named_location(title):
    # Exact names or conventional facility suffixes only. A mention in a
    # caption or keyword search is insufficient to identify the pictured place.
    point = library_location(title)
    if point:
        return point
    name = clean_html(title.replace("_", " ")).casefold()
    name = re.sub(r"[.,;:()]+", " ", name)
    name = " ".join(name.split())
    matches = []
    for candidate, (lat, lon, source, label, category) in poi_index().items():
        if category == "library":
            patterns = (f"{candidate} library", f"{candidate} branch", f"{candidate} public library")
        else:
            patterns = (candidate,)
        if any(re.match(rf"^{re.escape(p)}(?:$|\s+(?:toronto|ontario|canada|[0-9]{{1,4}})\b)", name)
               for p in patterns):
            matches.append({"lat": lat, "lon": lon, "source": source, "name": label, "category": category})
    if len(matches) == 1:
        return matches[0]
    if (place := resolve_local_address(title, poi_places())):
        return {"lat": float(place.latitude), "lon": float(place.longitude), "source": place.source.url,
                "name": place.name, "category": place.category}
    return intersection_location(title)


def commons_search(query, max_pages):
    continuation = {}
    for _ in range(max_pages):
        pages, continuation = commons_page(generator="search", gsrsearch=query, gsrnamespace=6, gsrlimit=50, **continuation)
        yield from pages
        if not continuation:
            break
        sleep(1)


def openverse_images(query, max_pages, source=""):
    headers = {"User-Agent": AGENT, "Accept": "application/json"}
    token = os.environ.get("OPENVERSE_ACCESS_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    filters = {"q": query, "page_size": 20, "license": "by,by-sa,cc0,pdm"}
    if source:
        filters["source"] = source
    for page in range(1, max_pages + 1):
        params = urlencode({**filters, "page": page})
        request = Request(f"https://api.openverse.org/v1/images/?{params}", headers=headers)
        with urlopen(request, timeout=20) as response:
            data = json.load(response)
        yield from data.get("results", [])
        if page >= data.get("page_count", page):
            break
        sleep(1)


def openverse_commons_title(hit):
    url = urlsplit(hit.get("foreign_landing_url") or "")
    if url.hostname != "commons.wikimedia.org":
        return None
    title = unquote(url.path).removeprefix("/wiki/")
    return title if title.startswith("File:") else None


def commons_photo(page, stats=None, location=None):
    stats = stats if stats is not None else Counter()
    info = next(iter(page.get("imageinfo", [])), None)
    point = next((item for item in page.get("coordinates", [])
                  if item.get("primary") and item.get("globe") == "earth"), None)
    if not info or info.get("mime") not in IMAGE_TYPES:
        stats["missing_or_unsupported_image"] += 1
        return None
    metadata = info.get("extmetadata", {})

    def field(key):
        return clean_html(metadata.get(key, {}).get("value", ""))

    captured = capture_range(field("DateTimeOriginal"))
    licence = field("LicenseShortName")
    if not captured:
        stats["missing_invalid_or_out_of_scope_capture_date"] += 1
        return None
    if not COMMONS_LICENCE.fullmatch(licence) or field("Restrictions") or not field("Artist") or not field("LicenseUrl"):
        stats["missing_attribution_or_unverified_licence"] += 1
        return None
    point = point or location or named_location(field("ObjectName") or page["title"].removeprefix("File:").rsplit(".", 1)[0])
    if not point:
        stats["unresolved_location"] += 1
        return None
    credit = field("Artist")
    if field("Attribution") and field("Attribution") != credit:
        credit += f" · {field('Attribution')}"
    return {
        "id": f"commons-{page['pageid']}",
        "title": field("ObjectName") or page["title"].removeprefix("File:").rsplit(".", 1)[0],
        "description": field("ImageDescription")[:1500],
        "captured_from": captured[0].isoformat(),
        "captured_to": captured[1].isoformat(),
        "latitude": point["lat"], "longitude": point["lon"],
        "image_url": clean_url(info["url"]), "thumbnail_url": clean_url(info.get("thumburl") or info["url"]),
        "source_url": info["descriptionurl"],
        "provider": "Wikimedia Commons", "attribution": credit,
        "licence": licence, "licence_url": field("LicenseUrl").replace("http://creativecommons.org/", "https://creativecommons.org/"),
        "context": {"photographer": field("Artist"), **(
            {"coordinateSource": point["source"],
             "coordinatePrecision": point.get("precision", "depicted facility location"),
             "coordinateConfidence": point.get("confidence", "provider-reported" if "precision" in point else "high"),
             **({"location": point["name"], "poiCategory": point["category"]} if "name" in point else {})}
            if "source" in point else {}
        )},
    }


def ring_contains(ring, x, y):
    inside = False
    for (ax, ay, *_), (bx, by, *_) in zip(ring, ring[1:]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            inside = not inside
    return inside


def toronto_polygons():
    polygons = []
    for geom in Geography.objects.filter(geography_set_id="toronto-158", geometry__isnull=False).values_list("geometry", flat=True):
        if not geom:
            continue
        if geom["type"] == "Polygon":
            polygons.append(geom["coordinates"])
        elif geom["type"] == "MultiPolygon":
            polygons.extend(geom["coordinates"])
    if not polygons:
        raise CommandError("Load the Toronto neighbourhood boundaries before verifying new photo coordinates.")
    return polygons


def contains_photo(polygons, record):
    x, y = float(record["longitude"]), float(record["latitude"])
    return any(ring_contains(rings[0], x, y) and not any(ring_contains(hole, x, y) for hole in rings[1:])
               for rings in polygons)


def is_image_url(value):
    url = urlsplit(value)
    if url.scheme != "https" or url.netloc not in MEDIA_HOSTS:
        return False
    connection = http.client.HTTPSConnection(url.hostname, timeout=8)
    try:
        headers = {"User-Agent": AGENT}
        method = "HEAD"
        if url.hostname == "cdn.kartaview.org":
            # This CDN omits image headers on HEAD. Request only one byte and
            # close after checking headers without reading the response body.
            method = "GET"
            headers["Range"] = "bytes=0-0"
        elif url.hostname.endswith(".wikimedia.org"):
            headers["Referer"] = "https://commons.wikimedia.org/"
        connection.request(method, urlunsplit(("", "", url.path or "/", url.query, "")), headers=headers)
        response = connection.getresponse()
        return response.status in (200, 206) and response.getheader("Content-Type", "").split(";", 1)[0] in IMAGE_TYPES
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def normalize(record):
    start = date.fromisoformat(record["captured_from"])
    end = date.fromisoformat(record["captured_to"])
    if not FIRST_DATE <= start <= end <= LAST_DATE:
        raise ValueError("Photo capture dates must fall within 2000–2026")
    photo = HistoricalPhoto(**{**record, "captured_from": start, "captured_to": end})
    photo.latitude = Decimal(str(photo.latitude)).quantize(Decimal("0.000001"))
    photo.longitude = Decimal(str(photo.longitude)).quantize(Decimal("0.000001"))
    w, s, e, n = TORONTO_EXTENT
    if not (w <= photo.longitude <= e and s <= photo.latitude <= n):
        raise ValueError("Photo coordinates outside Toronto")
    if not is_public_https(photo.source_url) or not is_public_https(photo.licence_url):
        raise ValueError("Missing HTTPS source or licence link")
    photo.full_clean(validate_unique=False)
    return photo


def is_public_https(value):
    parsed = urlsplit(value)
    return parsed.scheme == "https" and bool(parsed.hostname) and not parsed.username


class Command(BaseCommand):
    help = "Import validated Toronto photograph metadata; never download image bytes."

    def add_arguments(self, parser):
        parser.add_argument("--curated", action="store_true", help="Review the catalog for historical and educational relevance.")
        parser.add_argument("--category-tree", type=int, default=0,
                            help="Discover photos recursively, visiting at most this many Toronto Commons categories.")
        parser.add_argument("--discover", action="store_true", help="Discover geocoded Wikimedia Commons photographs.")
        parser.add_argument("--year", type=int, nargs="+", choices=range(FIRST_DATE.year, LAST_DATE.year + 1),
                            help="Discover photos in these Toronto capture years on Wikimedia Commons.")
        parser.add_argument("--pages-per-year", type=int, default=6,
                            help="Maximum Commons search pages per requested year (default: 6).")
        parser.add_argument("--year-offset", type=int, default=0,
                            help="Skip the first N Commons results in each requested year.")
        parser.add_argument("--commons-category", action="append", default=[], help="Add a location or thematic Commons category root.")
        parser.add_argument("--poi-count", type=int, default=0,
                            help="Search public facilities from geographically distinct cells, up to this count.")
        parser.add_argument("--keyword", action="append", default=[], help="Search Commons file titles and descriptions for this Toronto subject.")
        parser.add_argument("--openverse", action="append", default=[], help="Search Openverse and verify hits at their original source.")
        parser.add_argument("--structured-limit", type=int, default=0,
                            help="Check Commons structured locations for up to this many unresolved photos.")
        parser.add_argument("--diagnostics", type=Path, help="Write per-stage counts and rejection reasons as JSON.")
        parser.add_argument("--manifest", type=Path, help="Rights-reviewed metadata JSON, including archives or IIIF records.")
        parser.add_argument("--url-failures", type=Path, help="Export image URLs that failed this run’s checks.")
        parser.add_argument("--write-catalog", type=Path, help="Export the verified metadata used by this run.")

    def handle(self, *args, **options):
        if options["pages_per_year"] < 1:
            raise CommandError("--pages-per-year must be at least 1.")
        if options["year_offset"] < 0:
            raise CommandError("--year-offset must not be negative.")
        polygons = toronto_polygons()
        records = {}
        for item in json.loads(SEED.read_text(encoding="utf-8")) if SEED.exists() else []:
            records[item["id"]] = item
        if options["manifest"]:
            for item in json.loads(options["manifest"].read_text(encoding="utf-8")):
                records[item["id"]] = item

        stats = Counter(seed_or_manifest_candidates=len(records))
        seen_pages = set()
        unresolved = {}

        def collect(pages, strategy, expected_year=None):
            for page in pages:
                stats[f"discovered_{strategy}"] += 1
                key = page.get("pageid")
                if key in seen_pages:
                    stats["duplicate_discovery"] += 1
                    continue
                unresolved_before = stats["unresolved_location"]
                photo = commons_photo(page, stats)
                if key is not None and stats["unresolved_location"] > unresolved_before and len(unresolved) < options["structured_limit"]:
                    unresolved[key] = page
                if photo and expected_year and int(photo["captured_from"][:4]) != expected_year:
                    stats["capture_year_mismatch"] += 1
                    continue
                if key is not None:
                    seen_pages.add(key)
                if not photo:
                    continue
                if not contains_photo(polygons, photo):
                    stats["outside_toronto_boundary"] += 1
                    continue
                if photo["id"] in records:
                    stats["duplicate_discovery"] += 1
                    continue
                records[photo["id"]] = photo
                stats["new_metadata_candidates"] += 1

        if options["discover"]:
            queries = [{"titles": "|".join(REVIEWED_COMMONS)}] + [
                {"generator": "geosearch", "ggsprimary": "primary", "ggsnamespace": "6",
                 "ggscoord": f"{lat}|{lng}", "ggsradius": 1750, "ggslimit": 35}
                for lat, lng in CENTRES
            ]
            for params in queries:
                try:
                    continuation = {}
                    for _ in range(options["pages_per_year"]):
                        pages, continuation = commons_page(**params, **continuation)
                        collect(pages, "geographic")
                        if not continuation:
                            break
                        sleep(1)
                except (OSError, ValueError) as error:
                    stats["provider_query_failures"] += 1
                    self.stderr.write(f"Commons geographic query unavailable: {error}")
                    if isinstance(error, HTTPError) and error.code == 429:
                        break
                sleep(1)

        for year in sorted(set(options["year"] or [])):
            try:
                collect(commons_by_year(year, options["pages_per_year"], options["year_offset"]), "annual_search", year)
            except (OSError, ValueError) as error:
                stats["provider_query_failures"] += 1
                self.stderr.write(f"{year}: Commons discovery unavailable: {error}")
                if isinstance(error, HTTPError) and error.code == 429:
                    break

        if options["category_tree"]:
            try:
                collect(commons_category_tree(options["category_tree"], options["pages_per_year"],
                                              options["commons_category"]), "category")
            except (OSError, ValueError) as error:
                stats["provider_query_failures"] += 1
                self.stderr.write(f"Commons category discovery ended: {error}")
        poi_queries = []
        poi_cells = set()
        for lat, lon, _, name, category in sorted(poi_index().values(), key=lambda point: point[4]):
            if len(poi_queries) >= options["poi_count"]:
                break
            cell = (category, round(lat / 0.04), round(lon / 0.05))
            if cell in poi_cells:
                continue
            poi_cells.add(cell)
            suffix = " library" if category == "library" else ""
            poi_queries.append(f'"{name.replace(chr(34), "")}{suffix}"')
        for keyword in [*options["keyword"], *poi_queries]:
            try:
                collect(commons_search(f'{keyword} Toronto filetype:bitmap', options["pages_per_year"]), "keyword")
            except (OSError, ValueError) as error:
                stats["provider_query_failures"] += 1
                self.stderr.write(f"Commons keyword search unavailable: {error}")
                if isinstance(error, HTTPError) and error.code == 429:
                    break

        for keyword in [*options["openverse"], *(f"Toronto {query}" for query in poi_queries)]:
            try:
                titles = set()
                for hit in openverse_images(keyword, options["pages_per_year"]):
                    stats["discovered_openverse"] += 1
                    if title := openverse_commons_title(hit):
                        titles.add(title)
                    else:
                        stats["openverse_original_not_verifiable_with_configured_provider"] += 1
                if not titles:
                    for hit in openverse_images(keyword, options["pages_per_year"], source="wikimedia"):
                        stats["discovered_openverse"] += 1
                        if title := openverse_commons_title(hit):
                            titles.add(title)
                        else:
                            stats["openverse_original_not_verifiable_with_configured_provider"] += 1
                titles = sorted(titles)
                for offset in range(0, len(titles), 30):
                    collect(commons_query(titles="|".join(titles[offset:offset + 30])), "openverse_original")
            except (OSError, ValueError) as error:
                stats["provider_query_failures"] += 1
                self.stderr.write(f"Openverse discovery unavailable: {error}")
                if isinstance(error, HTTPError) and error.code == 429:
                    break

        unresolved_pages = list(unresolved.values())
        for offset in range(0, len(unresolved_pages), 30):
            batch = unresolved_pages[offset:offset + 30]
            try:
                points = resolve_commons_locations(API, batch, AGENT)
            except (OSError, ValueError) as error:
                stats["structured_query_failures"] += 1
                self.stderr.write(f"Structured location lookup unavailable: {error}")
                if isinstance(error, HTTPError) and error.code == 429:
                    break
                continue
            for page in batch:
                if (point := points.get(page["pageid"])) and (photo := commons_photo(page, location=point)):
                    if contains_photo(polygons, photo) and photo["id"] not in records:
                        records[photo["id"]] = photo
                        stats["structured_locations_recovered"] += 1
                        stats["new_metadata_candidates"] += 1
            sleep(1)

        self.stdout.write(f"Collected {len(records)} distinct metadata candidates. Verifying remote assets.")
        failures = []
        def verified(item):
            try:
                if item["id"] in EXCLUDED_PHOTO_IDS or not contains_photo(polygons, item):
                    return None, "excluded_or_outside_toronto"
                if options["curated"]:
                    context = photo_context(item) if item["provider"] == "Wikimedia Commons" else item.get("context")
                    if (not context or not all(context.get(key) for key in
                            ("category", "significance", "location", "photographer", "coordinateSource",
                             "coordinatePrecision", "coordinateConfidence"))
                            or (item["provider"] != "Wikimedia Commons"
                                and not is_public_https(context.get("rightsEvidenceUrl", "")))):
                        return None, "outside_editorial_scope_or_unverified_context"
                    item = {**item, "context": context}
                photo = normalize(item)
                if not is_image_url(photo.thumbnail_url):
                    failures.append({"id": photo.pk, "url": photo.thumbnail_url, "asset": "thumbnail"})
                    return None, "thumbnail_unavailable"
                if photo.image_url != photo.thumbnail_url and not is_image_url(photo.image_url):
                    failures.append({"id": photo.pk, "url": photo.image_url, "asset": "image"})
                    if photo.provider != "Wikimedia Commons":
                        return None, "full_image_unavailable"
                    # When the full-resolution host is unavailable, the successfully
                    # checked provider thumbnail is also a usable remote image.
                    photo.image_url = photo.thumbnail_url
                return photo, None
            except (ValidationError, ValueError, KeyError, ArithmeticError, TypeError) as error:
                self.stderr.write(f"Skipped {item.get('id', '?')}: {error}")
            return None, "invalid_record"

        unique_media = set()
        accepted = []
        with ThreadPoolExecutor(max_workers=3) as pool:
            for photo, reason in pool.map(verified, records.values()):
                if reason:
                    stats[reason] += 1
                    continue
                if photo.image_url in unique_media:
                    stats["duplicate_media"] += 1
                    continue
                unique_media.add(photo.image_url)
                accepted.append(photo)
        with transaction.atomic():
            existing_media = dict(HistoricalPhoto.objects.values_list("image_url", "id"))
            stored = []
            for photo in accepted:
                owner = existing_media.get(photo.image_url)
                if owner and owner != photo.pk:
                    stats["duplicate_existing_media"] += 1
                    continue
                values = {field.name: getattr(photo, field.name) for field in photo._meta.fields if not field.primary_key}
                HistoricalPhoto.objects.update_or_create(pk=photo.pk, defaults=values)
                stored.append(photo)
            accepted = stored
        if options["write_catalog"]:
            values = [{field.name: getattr(photo, field.name) for field in photo._meta.fields} for photo in accepted]
            options["write_catalog"].write_text(json.dumps(values, default=str, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if options["url_failures"]:
            options["url_failures"].write_text(json.dumps(failures, indent=2) + "\n", encoding="utf-8")
        if options["diagnostics"]:
            stats["distinct_media_candidates"] = len(records)
            stats["accepted"] = len(accepted)
            stats["failed_asset_checks"] = len(failures)
            options["diagnostics"].write_text(json.dumps(dict(sorted(stats.items())), indent=2) + "\n", encoding="utf-8")
        self.stdout.write(f"Verified and stored {len(accepted)} of {len(records)} distinct catalog candidates.")
