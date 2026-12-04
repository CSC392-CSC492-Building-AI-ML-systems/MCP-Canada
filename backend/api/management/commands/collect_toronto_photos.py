"""Resumable photo discovery. Checkpoints contain metadata and remote URLs only."""
from collections import Counter
from contextlib import closing
from datetime import date
import json
import os
from pathlib import Path
from math import ceil, hypot
import re
import sqlite3
from time import sleep, time
from urllib.error import HTTPError
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import IntegrityError, transaction
from shapely.geometry import Point

from api.historical_photos import EXCLUDED_PHOTO_IDS
from api.models import HistoricalPhoto, Place
from api.parks import ParksUnavailable, _parks, _release
from api.photo_collection import AGENT, COMMONS, Deferred, MetadataClient, image_status
from api.photo_context import photo_context
from api.photo_coverage import TorontoCoverage, unproject
from api.photo_geolocation import resolve_commons_locations, values as statement_values
from .import_historical_photos import (
    IMAGE_TYPES, MEDIA_HOSTS, capture_range, clean_html, commons_photo, contains_photo, depicts_place,
    named_location, normalize, openverse_commons_title, poi_index,
    toronto_polygons,
)

ROOTS = (
    "Toronto", "Neighbourhoods of Toronto", "Buildings in Toronto", "Architecture of Toronto",
    "Streets in Toronto", "Transport in Toronto", "Toronto Transit Commission", "Toronto Public Library",
    "Toronto waterfront", "Parks in Toronto", "Education in Toronto", "Construction in Toronto",
    "Cityscapes of Toronto", "Quality images of Toronto", "Night in Toronto", "Shopping centres in Toronto",
    "Hospitals in Toronto", "Cultural institutions in Toronto",
)
SKIP = re.compile(r"\b(maps|logos|flags|svg|diagrams|user pages|templates|185\d|18[6-9]\d|19\d\d)\b", re.I)
EARLY_YEARS = (*range(2000, 2009), 2014, 2018)
REGIONAL_TOPICS = (
    "community centre", "hospital", "shopping centre", "heritage building", "church",
    "housing development", "main street", "industrial", "redevelopment",
)
SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    kind TEXT NOT NULL, name TEXT NOT NULL, depth INTEGER NOT NULL,
    cursor TEXT NOT NULL DEFAULT '{}', state TEXT NOT NULL DEFAULT 'pending',
    detail TEXT NOT NULL DEFAULT '', ready REAL NOT NULL DEFAULT 0,
    PRIMARY KEY(kind, name)
);
CREATE TABLE IF NOT EXISTS candidates (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, ref TEXT NOT NULL, payload TEXT,
    state TEXT NOT NULL DEFAULT 'discovered', detail TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0, ready REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS metrics (name TEXT PRIMARY KEY, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS checksums (checksum TEXT PRIMARY KEY, photo_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS provider_pause (provider TEXT PRIMARY KEY, ready REAL NOT NULL);
CREATE TABLE IF NOT EXISTS balanced_jobs (
    kind TEXT NOT NULL, name TEXT NOT NULL, priority INTEGER NOT NULL,
    PRIMARY KEY(kind,name)
);
CREATE TABLE IF NOT EXISTS grid_cells (
    name TEXT PRIMARY KEY, neighbourhood TEXT NOT NULL, size INTEGER NOT NULL,
    hits INTEGER NOT NULL DEFAULT 0, split INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS balanced_hits (
    candidate_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
    PRIMARY KEY(candidate_id,kind,name)
);
CREATE TABLE IF NOT EXISTS asset_checks (
    url TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT 'pending',
    detail TEXT NOT NULL DEFAULT '', ready REAL NOT NULL DEFAULT 0
);
"""


def increment(db, name, count=1):
    db.execute("INSERT INTO metrics VALUES (?,?) ON CONFLICT(name) DO UPDATE SET count=count+excluded.count",
               (name, count))


def enqueue(db, kind, name, depth=0):
    db.execute("INSERT OR IGNORE INTO jobs(kind,name,depth) VALUES (?,?,?)", (kind, name, depth))


def candidate(db, provider, ref, payload=None):
    added = db.execute("INSERT OR IGNORE INTO candidates(id,provider,ref,payload) VALUES (?,?,?,?)",
                       (f"{provider}:{ref}", provider, ref, json.dumps(payload) if payload is not None else None))
    increment(db, "discovery_hits")
    increment(db, "unique_candidates" if added.rowcount else "duplicate_hits")


def enqueue_balanced(db, kind, name, priority, depth=0):
    enqueue(db,kind,name,depth)
    db.execute("INSERT INTO balanced_jobs VALUES (?,?,?) ON CONFLICT(kind,name) DO UPDATE SET priority=excluded.priority",
               (kind,name,priority))


def balanced_hit(db, provider, ref, job, payload=None):
    candidate(db, provider, ref, payload)
    db.execute("INSERT OR IGNORE INTO balanced_hits VALUES (?,?,?)",(f"{provider}:{ref}",job["kind"],job["name"]))


class Command(BaseCommand):
    coverage = None
    help = "Discover and publish Toronto photo metadata with durable discovery and verification checkpoints."

    def add_arguments(self, parser):
        parser.add_argument("--checkpoint", type=Path, default=Path(__file__).resolve().parents[3] / "photo-collection.sqlite3")
        parser.add_argument("--discovery-pages", type=int, default=180)
        parser.add_argument("--verify", type=int, default=1500)
        parser.add_argument("--depth", type=int, default=5)
        parser.add_argument("--poi-count", type=int, default=100)
        parser.add_argument("--interval", type=float, default=1.5)
        parser.add_argument("--provider", choices=("all", "commons", "openverse", "flickr"), default="all")
        parser.add_argument("--balanced", action="store_true", help="Prioritize underrepresented Toronto neighbourhoods.")
        parser.add_argument("--report", type=Path)
        parser.add_argument("--snapshot", type=Path, help="Export published photo metadata for database seeding.")
        parser.add_argument("--audit-assets", type=int, default=0, help="Recheck previously failed remote image URLs.")
        parser.add_argument("--retry-report", type=Path, help="Coverage Markdown with previous Commons URL failures.")

    def handle(self, *args, **options):
        if min(options["discovery_pages"], options["verify"], options["depth"], options["poi_count"]) < 0 or options["interval"] < 1:
            raise CommandError("Budgets must be nonnegative and the request interval must be at least one second.")
        self.client = MetadataClient(options["interval"])
        self.depth = options["depth"]
        self.coverage = TorontoCoverage() if options["balanced"] else None
        if self.coverage and len(self.coverage.neighbourhoods) != 158:
            raise CommandError("Load the 158 official Toronto neighbourhoods before balanced collection.")
        self.stdout.write(f"Checkpoint: {options['checkpoint']}")
        with closing(sqlite3.connect(options["checkpoint"], timeout=15)) as db:
            db.row_factory = sqlite3.Row
            db.executescript(SCHEMA)
            if "pages" not in {row["name"] for row in db.execute("PRAGMA table_info(jobs)")}:
                db.execute("ALTER TABLE jobs ADD COLUMN pages INTEGER NOT NULL DEFAULT 0")
            self.seed_balanced(db, options) if self.coverage else self.seed(db, options)
            self.discover(db, options)
            self.enrich(db, options)
            self.audit_assets(db, options["audit_assets"])
            self.report(db, options)
            if options["snapshot"]:
                if self.coverage:
                    self.assign_neighbourhoods()
                photos = self.published_photos().order_by("captured_from", "id").values()
                options["snapshot"].write_text(json.dumps(list(photos), default=str, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")

    def assign_neighbourhoods(self):
        changed = []
        for photo in self.published_photos().only("context", "latitude", "longitude").iterator():
            point = Point(float(photo.longitude), float(photo.latitude))
            assigned = self.coverage.neighbourhood(point)
            if assigned != photo.context.get("neighbourhoodId"):
                if assigned:
                    photo.context["neighbourhoodId"] = assigned
                else:
                    photo.context.pop("neighbourhoodId", None)
                changed.append(photo)
        HistoricalPhoto.objects.bulk_update(changed, ["context"], batch_size=200)

    def published_photos(self):
        return HistoricalPhoto.objects.filter(context__has_key="category").exclude(pk__in=EXCLUDED_PHOTO_IDS)

    def seed(self, db, options):
        provider = options["provider"]
        with db:
            if options["retry_report"]:
                urls = re.findall(r"\[Remote URL\]\((https://[^\s)]+)\)", options["retry_report"].read_text(encoding="utf-8"))
                db.executemany("INSERT OR IGNORE INTO asset_checks(url) VALUES (?)", ((url,) for url in urls))
            if provider in ("all", "commons"):
                for year in (*EARLY_YEARS, *(y for y in range(2000, 2027) if y not in EARLY_YEARS)):
                    enqueue(db, "category", f"{year} in Toronto")
                for root in ROOTS:
                    enqueue(db, "category", root)
                for topic in ("streetcar", "public library", "subway station", "waterfront", "public school", "architecture", "public park"):
                    enqueue(db, "search", f'Toronto "{topic}" nearcoord:30km,43.72,-79.38 filetype:bitmap')
                if options["retry_report"]:
                    for ref in set(re.findall(r"`commons-(\d+)`", options["retry_report"].read_text(encoding="utf-8"))):
                        candidate(db, "commons", ref)
            seen = set()
            names = []
            for lat, lon, _, name, category in poi_index().values():
                cell = category, round(lat / 0.025), round(lon / 0.035)
                if cell not in seen:
                    seen.add(cell)
                    names.append(f"{name} library" if category == "library" else name)
            for name in names[:options["poi_count"]]:
                if provider in ("all", "commons"):
                    enqueue(db, "search", f'Toronto "{name.replace(chr(34), "")}" filetype:bitmap')
                if provider in ("all", "openverse"):
                    enqueue(db, "openverse", f"Toronto {name}")
            if provider in ("all", "openverse"):
                for name in ("Toronto streetscape", "Toronto library", "Toronto TTC station", "Toronto waterfront", "Toronto public park"):
                    enqueue(db, "openverse", name)
                if os.environ.get("OPENVERSE_CLIENT_ID") and os.environ.get("OPENVERSE_CLIENT_SECRET"):
                    db.execute("UPDATE jobs SET ready=0 WHERE kind='openverse' AND detail IN ('HTTP 401','HTTP 403')")
            if provider in ("all", "flickr"):
                for year in range(2000, 2027):
                    enqueue(db, "flickr", str(year))
                for name in names[:options["poi_count"]]:
                    enqueue(db, "flickr_place", name)


    def register_cell(self, db, x, y, size, area, priority):
        name = f"{x},{y},{size}"
        enqueue_balanced(db,"grid",name,priority)
        db.execute("INSERT OR IGNORE INTO grid_cells(name,neighbourhood,size) VALUES (?,?,?)",(name,area,size))

    def discovery_places(self):
        for lat, lon, _, name, category in poi_index().values():
            yield lat, lon, name, category
        stops = Place.objects.filter(category="transit_stop", name__icontains="station").exclude(name__icontains=" at ")
        for lat, lon, name in stops.values_list("latitude", "longitude", "name").iterator():
            yield float(lat), float(lon), name, "transit_stop"
        try:
            _, names, shapes, _, _ = _parks(_release()["id"])
        except ParksUnavailable:
            return
        for name, shape in zip(names, shapes):
            if name != "Unnamed park":
                point = shape.representative_point()
                yield point.y, point.x, name, "park"

    def seed_balanced(self, db, options):
        provider = options["provider"]
        with db:
            if provider in ("commons","all"):
                for x,y,size,area,priority in self.coverage.grid():
                    self.register_cell(db,x,y,size,area,priority)
                for name in ("Scarborough, Ontario","North York, Toronto","Etobicoke","East York, Toronto",
                             "York, Toronto","Neighbourhoods of Toronto"):
                    enqueue_balanced(db,"category",name,-10000)
                for region in ("Scarborough", "North York", "Etobicoke", "East York", "York"):
                    for topic in REGIONAL_TOPICS:
                        enqueue_balanced(
                            db, "search",
                            f'"{region}" "{topic}" nearcoord:30km,43.72,-79.38 filetype:bitmap',
                            12,
                        )
                for key,(name,_) in self.coverage.neighbourhoods.items():
                    if self.coverage.counts[key] < 10:
                        term = name.replace(chr(34),"")
                        enqueue_balanced(db,"search",f'"{term}" nearcoord:30km,43.72,-79.38 filetype:bitmap',
                                         self.coverage.counts[key]*3)
            points = {}
            for lat, lon, name, category in self.discovery_places():
                area = self.coverage.neighbourhood(Point(lon,lat))
                if area is None:
                    continue
                point = (self.coverage.counts[area],name,category)
                points.setdefault((area,category),point)
            per_area = Counter()
            places = []
            for (area, _), (count, name, category) in sorted(points.items(), key=lambda item: item[1]):
                per_area[area] += 1
                places.append((per_area[area], count, name, category))
            for _, count, name, category in sorted(places)[:options["poi_count"]]:
                subject = name.replace(chr(34),"") + (" library" if category=="library" else "")
                if provider in ("commons","all"):
                    enqueue_balanced(db,"search",f'"{subject}" nearcoord:30km,43.72,-79.38 filetype:bitmap', count*3)
                if provider in ("openverse","all"):
                    enqueue_balanced(db,"openverse",f"Toronto {subject}",count*3)
                if provider in ("flickr","all"):
                    enqueue_balanced(db,"flickr_place",subject,count*3)

    def discover(self, db, options):
        provider = options["provider"]
        kinds = {"all": ("grid", "category", "search", "openverse", "flickr", "flickr_place"),
                 "commons": ("grid", "category", "search"), "openverse": ("openverse",), "flickr": ("flickr","flickr_place")}[provider]
        kinds = tuple(kind for kind in kinds if (kind != "grid" or self.coverage) and (not kind.startswith("flickr") or os.environ.get("FLICKR_API_KEY")))
        if not kinds:
            self.stdout.write("Flickr discovery saved in the queue. FLICKR_API_KEY is required to run it.")
            return
        paused = {row["provider"] for row in db.execute("SELECT provider FROM provider_pause WHERE ready>?", (time(),))}
        if "commons" in paused:
            paused.update(("grid","category","search"))
        for index in range(options["discovery_pages"]):
            due = [kind for kind in kinds if kind not in paused]
            if not due:
                break
            join = "JOIN balanced_jobs USING(kind,name)" if self.coverage else ""
            order = "priority, depth, pages, jobs.rowid" if self.coverage else "depth, pages, jobs.rowid"
            if self.coverage and index % 4 != 0 and "grid" in due:
                preferred = ["grid"]
            elif self.coverage and "grid" in due and len(due)>1:
                preferred = [kind for kind in due if kind!="grid"]
            else:
                preferred = due
            job = None
            for selection in (preferred,due):
                job = db.execute(f"""SELECT jobs.* FROM jobs {join} WHERE state='pending' AND ready<=? AND depth<=?
                    AND kind IN ({','.join('?' for _ in selection)}) ORDER BY {order} LIMIT 1""",
                                 (time(),self.depth,*selection)).fetchone()
                if job:
                    break
            if job is None:
                break
            kind, name = job["kind"], job["name"]
            try:
                with db:
                    cursor = self.discovery_page(db, job)
                    db.execute("UPDATE jobs SET cursor=?, state=?, detail='', pages=pages+1 WHERE kind=? AND name=?",
                               (json.dumps(cursor or {}), "pending" if cursor else "done", kind, name))
            except Deferred as error:
                with db:
                    db.execute("UPDATE jobs SET detail=?, ready=? WHERE kind=? AND name=?", (str(error), time()+error.delay, kind, name))
                    increment(db, f"{kind}_deferred")
                    db.execute("INSERT OR REPLACE INTO provider_pause VALUES (?,?)",
                               ("commons" if kind in ("grid","category","search") else kind,time()+error.delay))
                if kind in ("grid","category", "search"):
                    paused.update(("grid","category", "search"))
                else:
                    paused.add(kind)
                self.stderr.write(f"{kind} paused: {error}")
            except (HTTPError, ValueError) as error:
                reason = f"HTTP {error.code}" if isinstance(error, HTTPError) else str(error)
                with db:
                    db.execute("UPDATE jobs SET detail=?, ready=? WHERE kind=? AND name=?", (reason, time()+900, kind, name))
                    increment(db, f"{kind}_errors")
                if isinstance(error, HTTPError) and error.code in (401, 403):
                    paused.add(kind)
                self.stderr.write(f"{kind} query paused: {reason}")
            if index % 10 == 0:
                total = db.execute("SELECT count(*) FROM candidates").fetchone()[0]
                self.stdout.write(f"Discovery page {index+1}: {total} unique candidates")

    def discovery_page(self, db, job):
        kind, name, depth = job["kind"], job["name"], job["depth"]
        cursor = json.loads(job["cursor"])
        if kind == "grid":
            x,y,size = map(int,name.split(","))
            lon,lat = unproject(x + size/2,y + size/2)
            radius = ceil(hypot(size/2,size/2)+size*0.1)
            data = self.client.commons(list="geosearch",gscoord=f"{lat:.7f}|{lon:.7f}",
                                       gsradius=radius,gsnamespace=6,gslimit=100, **cursor)
            hits = data.get("query",{}).get("geosearch",[])
            for hit in hits:
                balanced_hit(db,"commons",str(hit["pageid"]),job)
            db.execute("UPDATE grid_cells SET hits=hits+? WHERE name=?",(len(hits),name))
            if (len(hits)>=100 or "continue" in data) and size>250:
                db.execute("UPDATE grid_cells SET split=1 WHERE name=?",(name,))
                for dx,dy in ((0,0),(0,size//2),(size//2,0),(size//2,size//2)):
                    if cell := self.coverage.cell(x+dx,y+dy,size//2):
                        self.register_cell(db,x+dx,y+dy,size//2,*cell)
                return None
            if len(hits)>=100 and "continue" not in data:
                increment(db,"grid_cells_at_minimum_saturated")
            return data.get("continue")
        if kind == "category":
            title = f"Category:{name}"
            scope = {"titles": title, "prop": "info", "redirects": 1} if not cursor else {}
            data = self.client.commons(list="categorymembers", cmtitle=title, cmnamespace="6|14",
                                       cmlimit=250, cmprop="ids|title|type", **scope, **cursor)
            hits = data.get("query", {}).get("categorymembers", [])
            if not hits and any(page.get("missing") for page in data.get("query", {}).get("pages", [])):
                increment(db, "missing_commons_categories")
            for hit in hits:
                if hit["ns"] == 6:
                    (balanced_hit(db,"commons",str(hit["pageid"]),job) if self.coverage else candidate(db,"commons",str(hit["pageid"])))
                elif not SKIP.search(hit["title"]):
                    child = hit["title"].removeprefix("Category:")
                    if self.coverage:
                        enqueue_balanced(db,"category",child,depth*10,depth+1)
                    else:
                        enqueue(db,"category",child,depth+1)
            return data.get("continue")
        if kind == "search":
            data = self.client.commons(list="search", srsearch=name, srnamespace=6, srlimit=100, **cursor)
            for hit in data.get("query", {}).get("search", []):
                if self.coverage:
                    balanced_hit(db,"commons",str(hit["pageid"]),job)
                else:
                    candidate(db,"commons",str(hit["pageid"]))
            return data.get("continue")
        def save(provider, ref, payload=None):
            if self.coverage:
                balanced_hit(db, provider, ref, job, payload)
            else:
                candidate(db, provider, ref, payload)

        page = cursor.get("page", 1)
        if kind == "openverse":
            data = self.client.openverse(name, page)
            for hit in data.get("results", []):
                if title := openverse_commons_title(hit):
                    save("commons_title", title.replace("_", " "))
                elif (url := urlsplit(hit.get("foreign_landing_url") or "")).hostname in ("www.flickr.com", "flickr.com"):
                    parts = url.path.strip("/").split("/")
                    if len(parts) >= 3 and parts[0] == "photos" and parts[2].isdigit():
                        save("flickr", parts[2])
                else:
                    save("openverse", hit["id"], hit)
            return {"page": page+1} if page < data.get("page_count", page) else None
        params = {"text": name, "min_taken_date": "2000-01-01 00:00:00", "max_taken_date": "2026-12-31 23:59:59"} if kind == "flickr_place" else {
            "min_taken_date": f"{name}-01-01 00:00:00", "max_taken_date": f"{name}-12-31 23:59:59"
        }
        data = self.client.flickr("flickr.photos.search", bbox="-79.65,43.57,-79.11,43.86", has_geo=1,
                                  license="4,5,9", media="photos", content_types=0, per_page=100, page=page, **params)
        for hit in data["photos"]["photo"]:
            save("flickr", hit["id"])
        return {"page": page+1} if page < int(data["photos"]["pages"]) else None

    def enrich(self, db, options):
        if not options["verify"]:
            return
        polygons = toronto_polygons()
        if self.coverage:
            rows = db.execute("""WITH origins AS (
                SELECT c.*, b.kind, j.priority, g.neighbourhood,
                       row_number() OVER (PARTITION BY c.id ORDER BY g.name IS NULL, j.priority, b.name) AS origin
                FROM candidates c JOIN balanced_hits b ON c.id=b.candidate_id
                JOIN balanced_jobs j ON b.kind=j.kind AND b.name=j.name
                LEFT JOIN grid_cells g ON b.kind='grid' AND b.name=g.name
                WHERE c.state IN ('discovered','temporary','pending_metadata') AND c.ready<=?
                AND (c.provider!='flickr' OR ?)
            ), spread AS (
                SELECT *, row_number() OVER (PARTITION BY neighbourhood ORDER BY priority,id) AS turn
                FROM origins WHERE origin=1
            ) SELECT * FROM spread ORDER BY turn,priority,id LIMIT ?""",
                (time(),bool(os.environ.get("FLICKR_API_KEY")),options["verify"])).fetchall()
        else:
            rows = db.execute("""SELECT * FROM candidates WHERE state IN ('discovered','temporary','pending_metadata')
                AND ready<=? AND (provider!='flickr' OR ?)
                ORDER BY CASE WHEN payload IS NOT NULL THEN 0 ELSE 1 END, rowid LIMIT ?""",
                (time(),bool(os.environ.get("FLICKR_API_KEY")),options["verify"])).fetchall()
        # A candidate already in the published catalog has established provenance.
        published = set(HistoricalPhoto.objects.filter(context__has_key="category").values_list("id", flat=True))
        for i in range(0, len(rows), 40):
            self.verify_batch(db, rows[i:i+40], polygons, published)
            self.stdout.write(f"Validation {min(i+40,len(rows))}/{len(rows)} candidates")

    def structured_entities(self, api, ids, _agent):
        provider = "commons" if api == COMMONS else "wikidata"
        data = self.client.request(provider,api,{"action":"wbgetentities","format":"json","ids":"|".join(ids),"props":"claims"})
        if "error" in data:
            raise ValueError(data["error"].get("code","Structured metadata error"))
        return data.get("entities",{})

    def set_status(self, db, row, state, detail, payload=None, delay=0):
        elapsed = max(delay, min(86400, 30 * 2 ** min(row["attempts"], 11))) if state == "temporary" else delay
        db.execute("""UPDATE candidates SET state=?,detail=?,payload=COALESCE(?,payload),
            attempts=attempts+1,ready=? WHERE id=?""",
                   (state, detail, json.dumps(payload) if payload is not None else None,
                    time()+elapsed, row["id"]))

    def verify_batch(self, db, rows, polygons, published):
        pages = {}
        for provider, option in (("commons","pageids"), ("commons_title","titles")):
            refs = [r["ref"] for r in rows if r["provider"] == provider
                    and (not r["payload"] or r["detail"].startswith("Thumbnail "))
                    and f"commons-{r['ref']}" not in published]
            if refs:
                try:
                    data = self.client.commons(prop="coordinates|imageinfo",
                                               iiprop="url|extmetadata|mime|sha1|metadata", iiurlwidth=330,
                                               **{option: "|".join(refs)})
                except (Deferred, HTTPError, ValueError) as error:
                    with db:
                        for row in rows:
                            if row["provider"] == provider and row["ref"] in refs:
                                self.set_status(db,row,"temporary",str(error),delay=getattr(error,"delay",0))
                    continue
                for entry in data.get("query", {}).get("pages", []):
                    pages[str(entry.get("pageid"))] = entry
                    pages[entry["title"]] = entry
                for alias in data.get("query", {}).get("normalized", []):
                    if alias["to"] in pages:
                        pages[alias["from"]] = pages[alias["to"]]
        unresolved = []
        prepared = {}
        for row in rows:
            entry = pages.get(row["ref"])
            if entry is None and row["payload"] and row["provider"] in ("commons","commons_title"):
                entry = json.loads(row["payload"])
            if not entry or "missing" in entry:
                continue
            info = next(iter(entry.get("imageinfo", [])), {})
            ext = info.get("extmetadata", {})
            if "DateTimeOriginal" not in ext:
                original = next((field["value"] for field in info.get("metadata", [])
                                 if field["name"].casefold() == "datetimeoriginal"), "")
                if original:
                    ext["DateTimeOriginal"] = {"value": original}
            prepared[row["id"]] = entry
            stats = Counter()
            try:
                commons_photo(entry, stats)
            except (TypeError, ValueError, KeyError):
                continue
            if (stats["unresolved_location"] or stats["missing_invalid_or_out_of_scope_capture_date"]) and entry.get("pageid"):
                unresolved.append(entry)
        with db:
            db.executemany("UPDATE candidates SET payload=? WHERE id=?",
                           ((json.dumps(entry),candidate_id) for candidate_id,entry in prepared.items()))
        points = {}
        if unresolved:
            try:
                claims = self.structured_entities(COMMONS, [f"M{page['pageid']}" for page in unresolved], AGENT)
                points = resolve_commons_locations(COMMONS, unresolved, AGENT, metadata=claims, lookup=self.structured_entities)
                with db:
                    for entry in unresolved:
                        image = next(iter(entry.get("imageinfo", [])), {})
                        ext = image.setdefault("extmetadata", {})
                        if ext.get("DateTimeOriginal", {}).get("value"):
                            continue
                        item = claims.get(f"M{entry['pageid']}", {})
                        dates = set()
                        for value in statement_values(item, "P571"):
                            if not isinstance(value, dict) or value.get("precision") not in (9, 10, 11):
                                continue
                            if not str(value.get("calendarmodel", "")).endswith("/Q1985727"):
                                continue
                            stamp = str(value.get("time", "")).lstrip("+")
                            stated = stamp[:{9:4, 10:7, 11:10}[value["precision"]]]
                            if capture_range(stated):
                                dates.add(stated)
                        if len(dates) == 1:
                            ext["DateTimeOriginal"] = {"value": next(iter(dates))}
                            entry["captureDateSource"] = f"https://commons.wikimedia.org/wiki/Special:EntityData/M{entry['pageid']}"
                            increment(db, "structured_capture_dates_recovered")
            except (Deferred, OSError, ValueError) as error:
                with db:
                    increment(db, "structured_lookup_failures")
                self.stderr.write(f"Structured metadata deferred: {error}")
        if self.coverage:
            def verification_priority(row):
                entry = prepared.get(row["id"])
                if entry:
                    try:
                        record = commons_photo(entry, Counter(), location=points.get(entry.get("pageid")))
                        if record:
                            point = Point(float(record["longitude"]), float(record["latitude"]))
                            return (False, *self.coverage.verification_priority(
                                point, date.fromisoformat(record["captured_from"]),
                                date.fromisoformat(record["captured_to"]),
                            ))
                    except (TypeError, ValueError, KeyError):
                        pass  # The main verification loop records validation failures.
                return (True,)
            rows = sorted(rows, key=verification_priority)
        for row in rows:
            state = db.execute("SELECT state,ready FROM candidates WHERE id=?",(row["id"],)).fetchone()
            if state["state"] == "temporary" and state["ready"] > time():
                continue
            entry = prepared.get(row["id"])
            try:
                with db:
                    self.verify_candidate(db,row,entry,points,polygons,published)
            except (ValidationError, ValueError, IntegrityError, TypeError, KeyError) as error:
                with db:
                    self.set_status(db,row,"rejected",type(error).__name__,entry)
            except (Deferred, OSError) as error:
                with db:
                    self.set_status(db,row,"temporary",str(error),entry,getattr(error,"delay",0))

    def verify_candidate(self, db, row, entry, points, polygons, published):
        provider, ref = row["provider"], row["ref"]
        if provider == "openverse":
            self.set_status(db,row,"pending_metadata","Original provider verification unavailable",delay=86400)
            return
        if provider in ("commons","commons_title"):
            photo_id = f"commons-{entry.get('pageid', ref) if entry else ref}"
            if photo_id in published:
                self.set_status(db,row,"verified","Already published",entry)
                return
            if not entry:
                state = "rejected" if provider == "commons" else "pending_metadata"
                self.set_status(db,row,state,"No source record returned",delay=86400)
                return
            stats = Counter()
            location = points.get(entry.get("pageid"))
            record = commons_photo(entry,stats,location=location)
            if not record:
                reason = next(iter(stats),"Metadata unresolved")
                status = "pending_metadata" if reason in ("unresolved_location","missing_invalid_or_out_of_scope_capture_date") else "rejected"
                self.set_status(db,row,status,reason,entry,86400)
                return
            if location and record["context"].get("coordinateSource") == location["source"]:
                increment(db,"structured_locations_recovered")
        else:
            record = self.flickr_record(ref)
            if not record:
                self.set_status(db,row,"pending_metadata","Flickr capture date, public licence or location is unresolved",delay=86400)
                return
        photo_id = record["id"]
        checksum = next(iter(entry.get("imageinfo", [])), {}).get("sha1") if entry else None
        if checksum:
            previous = db.execute("SELECT photo_id FROM checksums WHERE checksum=?",(checksum,)).fetchone()
            if previous and previous[0] != photo_id:
                self.set_status(db,row,"rejected","Duplicate image content checksum",entry)
                return
        if photo_id in EXCLUDED_PHOTO_IDS or not contains_photo(polygons,record):
            self.set_status(db,row,"rejected","Excluded subject or outside Toronto",entry)
            return
        review = {**record,"provider":"Wikimedia Commons"}
        context = photo_context(review)
        if not context and depicts_place(review):
            context = {**record["context"],"category":"Toronto streets and public places",
                       "significance":"Documents the appearance of this Toronto place at the time of the photograph.",
                       "location":record["context"].get("location") or record["title"],
                       "rank":0}
        if not context:
            self.set_status(db,row,"rejected","Subject not identifiable as urban or community history",entry)
            return
        context.setdefault("rank",2 if context.get("evidenceUrl") else 1)
        if self.coverage is not None:
            point = Point(float(record["longitude"]), float(record["latitude"]))
            if area := self.coverage.neighbourhood(point):
                context["neighbourhoodId"] = area
        if entry and entry.get("captureDateSource"):
            context["captureDateSource"] = entry["captureDateSource"]
        photo = normalize({**record,"context":context})
        point = Point(float(photo.longitude), float(photo.latitude))
        if self.coverage and photo.captured_from.year == photo.captured_to.year:
            if self.coverage.pin_year[point.x, point.y, photo.captured_from.year] >= 4:
                self.set_status(db, row, "pending_metadata", "Well-covered pin location and year", entry, 86400)
                return
        sleep(0.35)
        host = urlsplit(photo.thumbnail_url).hostname
        group = "wikimedia_media" if host and host.endswith(".wikimedia.org") else host
        pause = db.execute("SELECT ready FROM provider_pause WHERE provider=?",(group,)).fetchone()
        if pause and pause[0]>time():
            self.set_status(db,row,"temporary","Media provider cooldown",entry,pause[0]-time())
            return
        condition, detail, delay = image_status(photo.thumbnail_url, MEDIA_HOSTS, IMAGE_TYPES)
        if detail == "HTTP 429":
            db.execute("INSERT OR REPLACE INTO provider_pause VALUES (?,?)",(group,time()+max(30,delay)))
        if condition != "verified":
            self.set_status(db,row,condition,f"Thumbnail {detail}",entry,delay)
            return
        detail = "Remote thumbnail verified"
        if photo.image_url != photo.thumbnail_url:
            sleep(0.35)
            original, reason, retry_after = image_status(photo.image_url, MEDIA_HOSTS, IMAGE_TYPES)
            if reason == "HTTP 429":
                db.execute("INSERT OR REPLACE INTO provider_pause VALUES (?,?)",(group,time()+max(30,retry_after)))
            if original != "verified":
                increment(db,"full_size_fallbacks")
                photo.image_url = photo.thumbnail_url
                detail += f"; full-size {reason}; serving verified thumbnail"
        if HistoricalPhoto.objects.filter(image_url=photo.image_url).exclude(pk=photo.pk).exists():
            self.set_status(db,row,"rejected","Duplicate published media URL",entry)
            return
        values = {field.name: getattr(photo,field.name) for field in photo._meta.fields if not field.primary_key}
        with transaction.atomic():
            HistoricalPhoto.objects.update_or_create(pk=photo.pk,defaults=values)
        if self.coverage:
            self.coverage.record(point, photo.captured_from, photo.captured_to)
        published.add(photo.pk)
        if checksum:
            db.execute("INSERT OR IGNORE INTO checksums VALUES (?,?)",(checksum,photo.pk))
        self.set_status(db,row,"verified",detail,entry)

    def flickr_record(self, ref):
        data = self.client.flickr("flickr.photos.getInfo",photo_id=ref)["photo"]
        licence = {"4":("CC BY 2.0","https://creativecommons.org/licenses/by/2.0/"),
                   "5":("CC BY-SA 2.0","https://creativecommons.org/licenses/by-sa/2.0/"),
                   "9":("CC0","https://creativecommons.org/publicdomain/zero/1.0/")}.get(str(data.get("license")))
        dates = data.get("dates",{})
        captured = capture_range(dates.get("taken","")) if str(dates.get("takenunknown","1")) == "0" and str(dates.get("takengranularity")) == "0" else None
        owner = data.get("owner",{})
        artist = clean_html(owner.get("realname") or owner.get("username") or "")
        if not captured or not artist or not licence or not data.get("visibility",{}).get("ispublic"):
            return None
        title = clean_html(data["title"]["_content"])
        location = data.get("location",{})
        source = f"https://www.flickr.com/photos/{owner['nsid']}/{ref}/"
        if location.get("latitude") and int(location.get("accuracy",0)) >= 15:
            point = {"lat":location["latitude"],"lon":location["longitude"],"source":source,
                     "precision":"Flickr source geotag","confidence":"provider-reported"}
        else:
            point = named_location(title)
        if not point:
            return None
        sizes = self.client.flickr("flickr.photos.getSizes",photo_id=ref)["sizes"]["size"]
        images = {size["label"]:size["source"] for size in sizes}
        thumb = next((images[label] for label in ("Small 320","Small","Medium") if label in images),None)
        full = next((images[label] for label in ("Large","Medium 800","Medium 640","Medium") if label in images),thumb)
        if not thumb or not full:
            return None
        return {"id":f"flickr-{ref}","title":title,"description":clean_html(data["description"]["_content"])[:1500],
                "captured_from":captured[0].isoformat(),"captured_to":captured[1].isoformat(),
                "latitude":point["lat"],"longitude":point["lon"],"thumbnail_url":thumb,"image_url":full,
                "source_url":source,"provider":"Flickr","attribution":artist,"licence":licence[0],"licence_url":licence[1],
                "context":{"photographer":artist,"location":point.get("name",title),"coordinateSource":point["source"],
                           "coordinatePrecision":point.get("precision","depicted facility location"),
                           "coordinateConfidence":point.get("confidence","high")}}

    def audit_assets(self, db, limit):
        if limit < 0:
            raise CommandError("--audit-assets must be nonnegative.")
        rows = db.execute("SELECT url FROM asset_checks WHERE state IN ('pending','temporary') AND ready<=? LIMIT ?",
                          (time(),limit)).fetchall()
        for index, row in enumerate(rows):
            host = urlsplit(row["url"]).hostname
            group = "wikimedia_media" if host and host.endswith(".wikimedia.org") else host
            pause = db.execute("SELECT ready FROM provider_pause WHERE provider=?",(group,)).fetchone()
            if pause and pause[0] > time():
                continue
            state, detail, delay = image_status(row["url"],MEDIA_HOSTS,IMAGE_TYPES)
            ready = time()+max(60,delay) if state=="temporary" else 0
            with db:
                db.execute("UPDATE asset_checks SET state=?,detail=?,ready=? WHERE url=?",
                           (state,detail,ready,row["url"]))
                if detail=="HTTP 429":
                    db.execute("INSERT OR REPLACE INTO provider_pause VALUES (?,?)",(group,ready))
            if index % 10 == 0:
                self.stdout.write(f"Reviewed {index+1} previous image URLs")
            sleep(1)

    def report(self, db, options):
        annual = {}
        for year in range(2000,2027):
            photos = self.published_photos().filter(captured_from__gte=date(year,1,1), captured_to__lte=date(year,12,31))
            count = photos.count()
            annual[year] = {"photos": count, "distinct_pins": photos.values("latitude","longitude").distinct().count(),
                            "deficit_to_100": max(0,100-count)}
        counts = dict(db.execute("SELECT state,count(*) FROM candidates GROUP BY state").fetchall())
        metrics = dict(db.execute("SELECT name,count FROM metrics").fetchall())
        jobs = dict(db.execute("SELECT state,count(*) FROM jobs GROUP BY state").fetchall())
        self.stdout.write(f"Candidates by status: {counts}")
        self.stdout.write(f"Jobs by status: {jobs}")
        if options["report"]:
            active = list(self.published_photos().values("provider","licence","context"))
            options["report"].write_text(json.dumps({
                "candidates":counts,"metrics":metrics,"jobs":jobs,"annual":annual,"retries_this_run":self.client.retries,
                "published_photographs":len(active),
                "providers":Counter(photo["provider"] for photo in active),
                "categories":Counter(photo["context"]["category"] for photo in active),
                "licences":Counter(photo["licence"] for photo in active),
                "authentication":{
                    "openverse_credentials_configured": bool(os.environ.get("OPENVERSE_CLIENT_ID") and os.environ.get("OPENVERSE_CLIENT_SECRET")),
                    "flickr_api_key_configured": bool(os.environ.get("FLICKR_API_KEY")),
                },
                "coordinate_precision":Counter(photo["context"].get("coordinatePrecision","unspecified") for photo in active),
                "asset_audit":dict(db.execute("SELECT state,count(*) FROM asset_checks GROUP BY state").fetchall()),
                "reasons":[dict(row) for row in db.execute(
                    "SELECT state,detail,count(*) AS count FROM candidates GROUP BY state,detail ORDER BY count DESC")],
                "provider_blocks":[dict(row) for row in db.execute(
                    "SELECT kind,detail,count(*) AS count FROM jobs WHERE detail!='' GROUP BY kind,detail")],
            },indent=2)+"\n", encoding="utf-8")
