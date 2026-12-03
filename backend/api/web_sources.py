"""Backup web search for the AI teacher, limited to trusted sites.

The teacher uses this only when the saved historical records have nothing on a question.
It runs Claude's web search tool on an allow-list of sites (governments, CMHC, Statistics
Canada, universities, major news; never Wikipedia) and hands back only the text the search
cited, copied word for word, with its page title and link. Nothing here is checked by
the app, so the teacher must say so.
"""
from __future__ import annotations

import os
import re

# Sites the search may read. Subdomains are included (toronto.ca covers secure.toronto.ca).
TRUSTED_DOMAINS = [
    # Governments and public agencies
    "toronto.ca", "ontario.ca", "canada.ca", "statcan.gc.ca", "cmhc-schl.gc.ca",
    "ttc.ca", "metrolinx.com", "torontohousing.ca", "tpl.ca", "heritagetoronto.org",
    # Universities and reference works
    "utoronto.ca", "yorku.ca", "torontomu.ca", "thecanadianencyclopedia.ca",
    # News
    # thestar.com is left out: it blocks Anthropic's crawler, and the API rejects the whole search.
    "cbc.ca", "theglobeandmail.com", "globalnews.ca", "ctvnews.ca",
    "cp24.com", "nowtoronto.com", "blogto.com", "urbantoronto.ca", "torontolife.com",
]
EARLIEST_YEAR = 2000
MAX_SEARCHES = 3
MAX_QUOTES = 6
UNVERIFIED = ("Found by a web search of trusted sites. These pages are NOT checked by the app: "
              "say the answer comes from a web search, not a verified record.")


def _field(item, name):
    return item.get(name) if isinstance(item, dict) else getattr(item, name, None)


def _year(text) -> int | None:
    found = re.findall(r"\b(1[89]\d\d|20\d\d)\b", str(text or ""))
    return int(found[-1]) if found else None


def collect(content) -> list[dict]:
    """Cited quotes from a web-search response: only text the search tool itself cited."""
    page_age = {}
    for block in content or []:
        if _field(block, "type") == "web_search_tool_result":
            results = _field(block, "content")
            if isinstance(results, list):  # an error comes back as one object, not a list
                for result in results:
                    page_age[_field(result, "url")] = _field(result, "page_age")
    quotes = []
    for block in content or []:
        if _field(block, "type") != "text":
            continue
        for citation in _field(block, "citations") or []:
            if _field(citation, "type") != "web_search_result_location":
                continue
            url, quote = _field(citation, "url") or "", (_field(citation, "cited_text") or "").strip()
            if not quote or not url.startswith("https://") or "wikipedia.org" in url:
                continue
            age = page_age.get(url)
            year = _year(age)
            if year is not None and year < EARLIEST_YEAR:
                continue
            item = {"quote": quote, "title": _field(citation, "title") or "", "url": url,
                    "page_date": age or "date not shown"}
            if item not in quotes:
                quotes.append(item)
    return quotes[:MAX_QUOTES]


def _blocked_domains(exc) -> list[str]:
    """Domains the API says its crawler can't read ("...not accessible to our user agent: ['x.com']")."""
    message = str(exc)
    if "not accessible to our user agent" not in message:
        return []
    return re.findall(r"'([a-z0-9.-]+\.[a-z]{2,})'", message.split("user agent", 1)[1].split("]", 1)[0])


def search(question: str, neighbourhood: str = "", *, client=None) -> dict:
    """Search trusted sites about a Toronto neighbourhood question. Never raises."""
    question = (question or "").strip()[:300]
    if not question:
        return {"error": "Give the question to search for."}
    if client is None:
        api_key = os.environ.get("ANTHROPIC_API_KEY")
        if not api_key:
            return {"note": "Web search is not available (no Claude API key)."}
        import anthropic
        client = anthropic.Anthropic(api_key=api_key, max_retries=1,
                                     timeout=float(os.environ.get("TEACHER_WEB_TIMEOUT", "90")))
    place = f" in the Toronto neighbourhood {neighbourhood.strip()}" if (neighbourhood or "").strip() else " in Toronto"
    prompt = (f"Find what reliable sources say about this question{place}, for {EARLIEST_YEAR} or later: "
              f"{question}\nAnswer in two or three sentences, citing the sources. Only use pages about "
              f"this place. If the sources do not answer it, say so.")
    domains = list(TRUSTED_DOMAINS)
    for attempt in range(2):
        try:
            response = client.messages.create(
                model=os.environ.get("TEACHER_WEB_MODEL", "claude-haiku-5-5"),
                max_tokens=4096,  # room for thinking plus the cited answer; at 1024 the citations can be cut off
                output_config={"effort": "low"},  # a quick lookup, not deep reasoning
                messages=[{"role": "user", "content": prompt}],
                tools=[{"type": "web_search_20250305", "name": "web_search", "max_uses": MAX_SEARCHES,
                        "allowed_domains": domains}],
            )
            break
        except Exception as exc:  # network, rate limit, web search turned off for the organization...
            blocked = _blocked_domains(exc)
            if attempt == 0 and blocked and any(d in domains for d in blocked):
                print(f"[teacher] web search: dropping sites the crawler can't read: {blocked}", flush=True)
                domains = [d for d in domains if d not in blocked]
                continue
            print(f"[teacher] web search failed: {type(exc).__name__}: {str(exc)[:300]}", flush=True)
            return {"error": f"Web search failed ({type(exc).__name__})."}
    quotes = collect(_field(response, "content"))
    if not quotes:
        return {"note": "The web search of trusted sites found no source on this."}
    return {"unverified": UNVERIFIED, "web_sources": quotes}
