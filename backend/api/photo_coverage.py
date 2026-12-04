"""Spatial analysis for Toronto historical photos, independent of the map UI."""
from collections import Counter
from functools import cached_property
from math import asin, atan2, cos, floor, hypot, radians, sin, sqrt, degrees
from pathlib import Path
import json
from zlib import crc32

from shapely.geometry import Point, box, shape
from shapely.ops import transform, unary_union
from shapely.strtree import STRtree

from .models import Geography, HistoricalPhoto
from .historical_photos import EXCLUDED_PHOTO_IDS, FIRST_DATE, LAST_DATE

DATA = Path(__file__).resolve().parent / "data"
ORIGIN = radians(43.72), radians(-79.38)
EARTH_RADIUS = 6371008.8
YEARS = range(2000, 2027)


def project(lon, lat):
    """Local spherical azimuthal equidistant projection in metres."""
    phi, lam = map(radians, (lat, lon))
    phi0, lam0 = ORIGIN
    delta = lam - lam0
    angular = 2 * asin(min(1, sqrt(sin((phi - phi0) / 2) ** 2 + cos(phi) * cos(phi0) * sin(delta / 2) ** 2)))
    scale = EARTH_RADIUS * (angular / sin(angular) if angular else 1)
    return scale * cos(phi) * sin(delta), scale * (cos(phi0) * sin(phi) - sin(phi0) * cos(phi) * cos(delta))


def unproject(x, y):
    phi0, lam0 = ORIGIN
    radius = hypot(x, y)
    if not radius:
        return degrees(lam0), degrees(phi0)
    angular = radius / EARTH_RADIUS
    phi = asin(cos(angular) * sin(phi0) + y * sin(angular) * cos(phi0) / radius)
    lam = lam0 + atan2(x * sin(angular), radius * cos(phi0) * cos(angular) - y * sin(phi0) * sin(angular))
    return degrees(lam), degrees(phi)


def boundary_file(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))["features"]


class TorontoCoverage:
    def __init__(self):
        rows = Geography.objects.filter(geography_set_id="toronto-158", geometry__isnull=False).order_by("id")
        self.neighbourhoods = {row.id: (row.name, shape(row.geometry)) for row in rows if row.geometry}
        self.ids = list(self.neighbourhoods)
        self.areas = [self.neighbourhoods[key][1] for key in self.ids]
        self.index = STRtree(self.areas)
        self.downtown = shape(boundary_file("photo-downtown-plan.geojson")[0]["geometry"])
        self.municipalities = {f["properties"]["name"]: shape(f["geometry"])
                               for f in boundary_file("photo-former-municipalities.geojson")}
        self.photos = list(HistoricalPhoto.objects.filter(context__has_key="category",
                                                          captured_from__gte=FIRST_DATE, captured_to__lte=LAST_DATE)
                           .exclude(pk__in=EXCLUDED_PHOTO_IDS)
                           .values("id", "latitude", "longitude", "provider", "captured_from", "captured_to",
                                   "source_url", "thumbnail_url", "licence"))
        self.counts = Counter()
        self.year_counts = Counter()
        self.neighbourhood_year = Counter()
        self.pin_year = Counter()
        self.pin_locations = Counter()
        for photo in self.photos:
            self.record(Point(float(photo["longitude"]), float(photo["latitude"])),
                        photo["captured_from"], photo["captured_to"])

    def record(self, point, start, end):
        area = self.neighbourhood(point)
        self.counts[area] += 1
        self.pin_locations[point.x, point.y] += 1
        if start.year == end.year:
            self.year_counts[start.year] += 1
            self.neighbourhood_year[area, start.year] += 1
            self.pin_year[point.x, point.y, start.year] += 1

    def verification_priority(self, point, start, end):
        area = self.neighbourhood(point)
        year = start.year if start.year == end.year else None
        return (
            area is None,
            self.counts[area] != 0,
            year is None or self.year_counts[year] >= 100,
            self.neighbourhood_year[area, year] != 0,
            self.downtown.covers(point),
            self.pin_year[point.x, point.y, year] != 0,
            self.pin_locations[point.x, point.y] == 0,
        )

    def neighbourhood(self, point):
        matches = self.index.query(point, predicate="covered_by")
        if len(matches) == 1:
            return self.ids[int(matches[0])]
        return None

    @cached_property
    def projected(self):
        areas = [transform(project, polygon) for polygon in self.areas]
        return areas, STRtree(areas), unary_union(areas)

    def cell(self, x, y, size):
        areas, tree, _ = self.projected
        square = box(x, y, x + size, y + size)
        hits = [(areas[int(i)].intersection(square).area, self.ids[int(i)])
                for i in tree.query(square, predicate="intersects")]
        land_area = sum(area for area, _ in hits)
        if land_area < size * size * 0.01:
            return None
        key = max(hits)[1]
        center = Point(*unproject(x + size / 2, y + size / 2))
        downtown = self.downtown.covers(center)
        # Empty areas first, then neighbourhoods with the most unfilled years.
        gaps = sum(self.neighbourhood_year[key, year] == 0 for year in YEARS if self.year_counts[year] < 100)
        deficit = (2000 if downtown else 0) + min(self.counts[key], 500) * 3 - gaps
        priority = deficit * 100 + crc32(f"{x},{y},{size}".encode()) % 100
        return key, priority

    def grid(self, size=1000):
        _, _, land = self.projected
        west, south, east, north = land.bounds
        for x in range(floor(west / size) * size, int(east) + 1, size):
            for y in range(floor(south / size) * size, int(north) + 1, size):
                if metadata := self.cell(x, y, size):
                    yield x, y, size, *metadata
