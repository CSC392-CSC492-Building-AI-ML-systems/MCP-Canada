"""Compare the published Toronto photo catalog with a pre-collection snapshot."""
import csv
import json
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from shapely.geometry import Point

from api.photo_coverage import TorontoCoverage, YEARS


def summarize(coverage, rows):
    areas, area_years, years, municipalities, providers = (Counter() for _ in range(5))
    pins, local_pins, local_providers = (defaultdict(set) for _ in range(3))
    downtown = 0
    for row in rows:
        point = Point(float(row["longitude"]), float(row["latitude"]))
        area = coverage.neighbourhood(point)
        areas[area] += 1
        downtown += coverage.downtown.covers(point)
        providers[row["provider"]] += 1
        matches = [name.title() for name, shape in coverage.municipalities.items() if shape.covers(point)]
        municipalities[matches[0] if len(matches) == 1 else "Unassigned"] += 1
        start, end = (int(str(row[key])[:4]) for key in ("captured_from", "captured_to"))
        if start == end and start in YEARS:
            years[start] += 1
            area_years[area, start] += 1
            pins[start].add((point.x, point.y))
            local_pins[area, start].add((point.x, point.y))
            local_providers[area, start].add(row["provider"])
    return areas, area_years, years, municipalities, downtown, pins, providers, local_pins, local_providers


class Command(BaseCommand):
    help = "Write the before-and-after Toronto historical photo geography report."

    def add_arguments(self, parser):
        for arg in ("baseline", "checkpoint", "output"):
            parser.add_argument(f"--{arg}", type=Path, required=True)

    def handle(self, baseline, checkpoint, output, **options):
        coverage = TorontoCoverage()
        if len(coverage.neighbourhoods) != 158:
            raise CommandError("Load the 158 official Toronto neighbourhoods before reporting.")
        before = json.loads(baseline.read_text(encoding="utf-8"))
        after = coverage.photos
        a0, m0, y0, f0, d0, p0, s0, lp0, ls0 = summarize(coverage, before)
        a1, m1, y1, f1, d1, p1, s1, lp1, ls1 = summarize(coverage, after)
        output.mkdir(parents=True, exist_ok=True)
        with (output / "toronto-photo-neighbourhood-year.csv").open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerow(("neighbourhood_id", "neighbourhood", "year", "photos_before", "photos_after",
                             "pins_before", "pins_after", "providers_before", "providers_after", "uncovered_after"))
            for area, (name, _) in coverage.neighbourhoods.items():
                for year in YEARS:
                    key = area, year
                    writer.writerow((area, name, year, m0[key], m1[key], len(lp0[key]), len(lp1[key]),
                                     "|".join(sorted(ls0[key])), "|".join(sorted(ls1[key])), int(m1[key] == 0)))
        with sqlite3.connect(checkpoint.resolve().as_uri() + "?mode=ro", uri=True) as db:
            grid = db.execute("""
                SELECT size, state, count(*), sum(g.hits), sum(g.split)
                FROM grid_cells g JOIN jobs j ON j.kind='grid' AND j.name=g.name
                GROUP BY size, state ORDER BY size DESC, state
            """).fetchall()
            grid_delays = db.execute("""
                SELECT detail, count(*) FROM jobs
                WHERE kind='grid' AND state='pending' AND detail!=''
                GROUP BY detail ORDER BY count(*) DESC, detail
            """).fetchall()
            candidate_states = db.execute("""
                SELECT state, count(*) FROM candidates
                WHERE id IN (SELECT candidate_id FROM balanced_hits)
                GROUP BY state ORDER BY count(*) DESC
            """).fetchall()
            unresolved = db.execute("""
                SELECT detail, count(*) FROM candidates
                WHERE id IN (SELECT candidate_id FROM balanced_hits)
                AND state IN ('pending_metadata','rejected','temporary')
                GROUP BY detail ORDER BY count(*) DESC, detail LIMIT 12
            """).fetchall()
        new = {row["id"] for row in after} - {row["id"] for row in before}
        lines = [
            "# Toronto historical photo geographic coverage", "",
            f"The catalog grew from **{len(before)} to {len(after)} photographs**, with **{len(new)} newly verified records**. "
            f"Coverage grew from **{158 - sum(a0[key] == 0 for key in coverage.ids)} to "
            f"{158 - sum(a1[key] == 0 for key in coverage.ids)} of 158 neighbourhoods**.", "",
            f"{sum(y1[year] >= 100 for year in YEARS)} of 27 years reach 100 photos. "
            f"{sum(len(p1[year]) >= 50 for year in YEARS)} reach 50 distinct pin locations. "
            f"The catalog is {max(0, 2700 - len(after))} photos short of 2,700 overall.", "",
            "Counts use exact point-in-polygon membership. Points outside a boundary or on a shared edge are unassigned. "
            "Annual counts use verified single capture years. Pin counts group identical coordinates within each year.", "",
            "## Annual coverage", "",
            "| Year | Photos before | Photos after | Pins before | Pins after | Photos short of 100 |",
            "|---|---:|---:|---:|---:|---:|",
        ]
        lines.extend(f"| {year} | {y0[year]} | {y1[year]} | {len(p0[year])} | {len(p1[year])} | "
                     f"{max(0, 100 - y1[year])} |" for year in YEARS)
        lines.extend(["", "## Former municipalities", "", "| Area | Before | After |", "|---|---:|---:|"])
        lines.extend(f"| {name} | {f0[name]} | {f1[name]} |"
                     for name in sorted({name.title() for name in coverage.municipalities} | {"Unassigned"}))
        lines.extend([
            "", "## Downtown share", "",
            f"The City Downtown Plan boundary contains {d0} of {len(before)} photos before ({100*d0/max(1,len(before)):.1f}%) "
            f"and {d1} of {len(after)} after ({100*d1/max(1,len(after)):.1f}%). "
            f"Outside it, the totals are {len(before)-d0} and {len(after)-d1}. The target is below 30%.",
            "", "## Neighbourhoods", "",
            f"{sum(a1[key] >= 10 for key in coverage.ids)} neighbourhoods have at least 10 photos. "
            f"{a1[None]} catalog photographs have no unambiguous neighbourhood assignment.", "",
            "[Neighbourhood-by-year matrix](toronto-photo-neighbourhood-year.csv)", "",
            "The following neighbourhoods still have no photographs.", "",
            ", ".join(sorted(coverage.neighbourhoods[key][0] for key in coverage.ids if not a1[key])) + ".", "",
            "| Neighbourhood | Before | After |", "|---|---:|---:|",
        ])
        lines.extend(f"| {name} | {a0[key]} | {a1[key]} |"
                     for key, (name, _) in sorted(coverage.neighbourhoods.items(), key=lambda item: item[1][0]))
        lines.extend(["", "## Spatial discovery", "",
                      "The initial grid covers cells with at least 1% overlap with the City's neighbourhood polygons. "
                      "Search radii overlap at cell edges. Raw hits can repeat across cells. "
                      "Saturated larger cells are subdivided. Pending cells remain in the resumable checkpoint.",
                      "", "| Cell width (m) | Checkpoint state | Cells | Raw hits | Cells split |",
                      "|---:|---|---:|---:|---:|"])
        lines.extend(f"| {size} | {state} | {count} | {hits or 0} | {split or 0} |"
                     for size, state, count, hits, split in grid)
        if grid_delays:
            lines.extend(["", "| Outstanding grid provider response | Cells |", "|---|---:|"])
            lines.extend(f"| {detail.replace(chr(124), '/')} | {count} |" for detail, count in grid_delays)
        lines.extend(["", "## Candidate review", "",
                      "Checkpoint totals include rediscovered catalog records and are deduplicated across discovery paths.",
                      "", "| State | Records |", "|---|---:|"])
        lines.extend(f"| {state} | {count} |" for state, count in candidate_states)
        lines.extend(["", "| Most frequent unresolved or rejected reasons | Records |", "|---|---:|"])
        lines.extend(f"| {reason.replace(chr(124), '/')} | {count} |" for reason, count in unresolved)
        lines.extend(["", "## Providers", "", "| Provider | Before | After |", "|---|---:|---:|"])
        lines.extend(f"| {name} | {s0[name]} | {s1[name]} |" for name in sorted(s0.keys() | s1.keys()))
        lines.extend(["", "| Licence | Newly verified photos |", "|---|---:|"])
        licences = Counter(row["licence"] for row in after if row["id"] in new)
        lines.extend(f"| {licence} | {count} |" for licence, count in licences.most_common())
        lines.extend([
            "", "Wikimedia Commons searches use the public API. Each newly published image requires a supported licence, "
            "attribution, capture evidence, Toronto location and a reachable remote thumbnail. "
            "A grid hit alone does not establish capture date or location confidence.",
            "", "Institutional archive records require item-level rights and online image confirmation. "
            "No institutional archive images were added in this run. Scarborough Series 1762 and North York Series 249 "
            "end before 2000. The City finding aid for Scarborough Series 2345 lists dated in-scope files, including "
            "Bellamy Road North and Grace Street (2001) and Birchmount Road and Huntingwood Drive (2002). "
            "It identifies the City as copyright holder. Remote image access and permission to publish were unverified. "
            "Etobicoke Series 497 extends to 2002, with most records from 1952–1985. "
            "The highlighted York and East York material in the City guide is predominantly older. "
            "TPL's Digital Archive allows reuse of public-domain items, with separate rights for the Toronto Star collection. "
            "Openverse and Flickr were outside this Commons discovery run. Direct Flickr API searches require a key. "
            "[Scarborough finding aid](https://7078.sydneyplus.com/archive/final/Portal/Default.aspx?component=AABC&record=b3fb32f5-773e-4a19-a5f8-df70ddcfcef8) · "
            "[Etobicoke holdings](https://www.toronto.ca/city-government/accountability-operations-customer-service/access-city-information-or-records/city-of-toronto-archives/whats-in-the-archives/government-records/township-borough-and-city-of-etobicoke/) · "
            "[TPL copyright and licences](https://tpl.ca/digital-archive/licences/)",
            "", "[City neighbourhoods](https://open.toronto.ca/dataset/neighbourhoods/) · "
            "[Former municipality boundaries](https://open.toronto.ca/dataset/former-municipality-boundaries/) · "
            "[City Downtown Plan boundary](https://gis.toronto.ca/arcgis/rest/services/cot_geospatial11/FeatureServer/44) · "
            "[City Archives former municipalities](https://www.toronto.ca/city-government/accountability-operations-customer-service/access-city-information-or-records/city-of-toronto-archives/whats-in-the-archives/research-by-topic/resources-on-former-municipalities/)",
        ])
        lines.extend(["", "## Newly verified records", "",
                      "| Capture dates | Neighbourhood | Source record | Licence | Verified thumbnail |",
                      "|---|---|---|---|---|"])
        for row in sorted(after, key=lambda item: (item["captured_from"], item["id"])):
            if row["id"] not in new:
                continue
            point = Point(float(row["longitude"]), float(row["latitude"]))
            area = coverage.neighbourhood(point)
            name = coverage.neighbourhoods[area][0] if area else "Unassigned"
            dates = str(row["captured_from"])
            if row["captured_from"] != row["captured_to"]:
                dates += f" to {row['captured_to']}"
            lines.append(f"| {dates} | {name} | [{row['id']}](<{row['source_url']}>) | "
                         f"{row['licence']} | [Thumbnail](<{row['thumbnail_url']}>) |")
        (output / "toronto-photo-geographic-coverage.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
