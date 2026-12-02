"""Hand-checked historical records the AI teacher may quote.

Each record in data/historical_records.json ties a few quotes, copied word for word from a
named source (City of Toronto, CMHC, news, ...), to one 158-model neighbourhood and a period.
The teacher may give a cause only when a record's quote states one. Only records about 2000
or later are used; the app's data starts in 2001.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

DATA_DIR = Path(__file__).parent / "data"
RECORDS_FILE = DATA_DIR / "historical_records.json"
EARLIEST_YEAR = 2000
CITY_WIDE = "toronto"


@lru_cache(maxsize=1)
def load_records() -> tuple[dict, ...]:
    """Every record from 2000 on, read once."""
    data = json.loads(RECORDS_FILE.read_text(encoding="utf-8"))
    return tuple(r for r in data["records"] if r["start_year"] >= EARLIEST_YEAR)


@lru_cache(maxsize=1)
def _children_of_140() -> dict[str, list[str]]:
    """toronto-140-N -> the 158-model neighbourhoods inside it."""
    links = json.loads((DATA_DIR / "toronto_158_to_140.json").read_text(encoding="utf-8"))["links"]
    children: dict[str, list[str]] = {}
    for child, link in links.items():
        children.setdefault(link["parent"], []).append(child)
    return children


def resolve(neighbourhood: str) -> list[str]:
    """Geography ids for a 158 or 140 id, a neighbourhood number or a name ("Regent Park")."""
    text = (neighbourhood or "").strip()
    if not text:
        return []
    if text.startswith("toronto-140-"):
        return sorted(_children_of_140().get(text, []))
    if text.startswith("toronto-158-"):
        return [text]
    if text.isdigit():
        return [f"toronto-158-{int(text)}"]
    wanted = text.casefold()
    return sorted({r["geography_id"] for r in load_records() if r["neighbourhood"].casefold() == wanted})


def search(query: str) -> list[str]:
    """Ids of records whose topic, title, quotes or neighbourhood contain every word of the query
    (for places that are not neighbourhoods, like "Honest Ed's" or "Mirvish Village")."""
    words = [w for w in re.findall(r"[a-z0-9]+", (query or "").casefold()) if len(w) > 2]
    if not words:
        return []
    found = []
    for r in load_records():
        text = " ".join([r["neighbourhood"], r["topic"], r["title"], *r["quotes"]]).casefold()
        if all(w in text for w in words):
            found.append(r["id"])
    return found


def _overlaps(record: dict, start_year: int | None, end_year: int | None) -> bool:
    if end_year is not None and record["start_year"] > end_year:
        return False
    if start_year is not None and record["end_year"] is not None and record["end_year"] < start_year:
        return False
    return True


def records_for(geography_id: str, start_year: int | None = None, end_year: int | None = None) -> list[dict]:
    """Records for one neighbourhood plus city-wide ones, limited to periods that overlap the years."""
    return [r for r in load_records()
            if r["geography_id"] in (geography_id, CITY_WIDE) and _overlaps(r, start_year, end_year)]
