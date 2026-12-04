"""Resolve published Commons camera or subject coordinates from structured data."""
import json
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def entities(api, ids, agent):
    query = urlencode({"action": "wbgetentities", "format": "json", "ids": "|".join(ids), "props": "claims"})
    with urlopen(Request(f"{api}?{query}", headers={"User-Agent": agent}), timeout=20) as response:
        data = json.load(response)
    if "error" in data:
        raise ValueError(data["error"].get("info", "Structured photo metadata unavailable"))
    return data.get("entities", {})


def values(entity, property_id):
    statements = entity.get("statements", entity.get("claims", {})).get(property_id, [])
    return [
        statement.get("mainsnak", {}).get("datavalue", {}).get("value")
        for statement in statements if statement.get("rank") != "deprecated"
    ]


def source_point(entity, property_id):
    candidates = {
        (v["latitude"], v["longitude"])
        for v in values(entity, property_id)
        if isinstance(v, dict) and str(v.get("globe", "")).endswith("/Q2")
        and v.get("precision") is not None and 0 < v["precision"] <= 0.001
        and "latitude" in v and "longitude" in v
    }
    return next(iter(candidates)) if len(candidates) == 1 else None


def resolve_commons_locations(commons_api, pages, agent, metadata=None, lookup=None):
    """Prefer a camera coordinate. A single depicted Wikidata item is a separate fallback."""
    ids = [f"M{page['pageid']}" for page in pages]
    lookup = lookup or entities
    if metadata is None:
        metadata = lookup(commons_api, ids, agent)
    points = {}
    related = {}
    for media_id, item in metadata.items():
        for prop, precision in (("P1259", "camera position"), ("P9149", "depicted location")):
            if point := source_point(item, prop):
                points[media_id] = (*point, f"https://commons.wikimedia.org/wiki/Special:EntityData/{media_id}", precision)
                break
        if media_id not in points:
            depicts = {value["id"] for value in values(item, "P180") if isinstance(value, dict) and "id" in value}
            if len(depicts) == 1:
                related[media_id] = depicts.pop()
    if related:
        locations = lookup("https://www.wikidata.org/w/api.php", sorted(set(related.values())), agent)
        for media_id, item_id in related.items():
            subject = locations.get(item_id, {})
            classes = {v.get("id") for v in values(subject, "P31") if isinstance(v, dict)}
            if item_id == "Q172" or classes.intersection({"Q515", "Q6256", "Q56061", "Q82794", "Q1549591"}):
                continue
            if point := source_point(subject, "P625"):
                points[media_id] = (*point, f"https://www.wikidata.org/wiki/{item_id}", "depicted Wikidata location")
    return {int(media_id[1:]): dict(lat=lat, lon=lng, source=source, precision=precision)
            for media_id, (lat, lng, source, precision) in points.items()}


def street_name(value):
    import re

    value = re.sub(r"[^\w ]", " ", value.casefold()).split()
    aliases = {"street": "st", "avenue": "ave", "road": "rd", "drive": "dr", "boulevard": "blvd",
               "east": "e", "west": "w", "north": "n", "south": "s"}
    return " ".join(aliases.get(word, word) for word in value)


def resolve_local_address(title, places):
    """Use the address of a known facility only when the title starts with it."""
    import re

    title = street_name(title)
    if not re.match(r"^\d+ ", title):
        return None
    nearby = []
    for place in places:
        attrs = place.properties.get("source_attributes", {})
        addresses = (attrs.get("Address"), attrs.get("ADDRESS_FULL"), attrs.get("ADDRESS"))
        for address in addresses:
            if not isinstance(address, str):
                continue
            key = street_name(address.split(",")[0])
            if key and (title == key or title.startswith(f"{key} ")):
                nearby.append(place)
                break
    unique = {(place.latitude, place.longitude) for place in nearby}
    return nearby[0] if len(unique) == 1 else None
