# Repository architecture

## Request and data flow

1. The browser opens Next.js pages in `frontend/src/app/`.
2. Frontend requests to `/api/*` are rewritten by `frontend/next.config.ts` to Django,
   using `BACKEND_URL` (default `http://127.0.0.1:8000`). Browser traffic stays same-origin.
3. Django routes `backend/api/urls.py` to read-only data, travel, inflation and teacher services.
4. Imported data is stored using Django models/migrations in SQLite. The default file is
   `backend/db.sqlite3`; `DJANGO_DB_PATH` can select another absolute path.
5. External MCP/API tools are separate from imported data. MCP results can be cached with
   provenance; failures do not turn missing values into invented neighbourhood observations.

## Main frontend routes

| Route | Purpose |
|---|---|
| `/` | Landing page and links into exploration |
| `/housing/personalize/` | Choose a personalization workflow |
| `/housing/profile/` | Budget, two destinations, travel mode, priorities and factor weights |
| `/housing/recommended/` | Ranked neighbourhoods using available data and weighted factors |
| `/housing/` | Map, selected neighbourhood, Census timeline and metric sidebar |
| `/housing/across-time/` | Compare periods for a selected neighbourhood |
| `/housing/compare/` | Compare selected neighbourhoods |

`ExplorationWorkspace` owns the selected geography, boundary set and Census year.
`HousingMap` and the details panel share that selection. `CensusTimeline` changes the
Census data year; it does not switch the basemap to an old photograph.

`components/workflow/scoring.ts` defines shared factor calculations. The sidebar,
comparison table/charts and recommendation ranking use that code. Travel times come
from `lib/routing.ts` through shared commute hooks/loaders, not from the language model.
Destination 1 and 2 have independent weights. Legacy `work`/`school` storage and trip keys
remain internal compatibility identifiers, not restrictions on destination type.

## API entry points

| Endpoint | Purpose / input |
|---|---|
| `GET /api/health/` | Django initialization and proxy connectivity; not a data completeness check |
| `GET /api/catalog/` | Imported releases, geography and indicator metadata |
| `GET /api/boundaries/` | Boundary GeoJSON; see view validation for accepted filters |
| `GET /api/observations/` | Explicit `geography_id`, `indicator_id`, `source_id` selection |
| `GET /api/observations/batch/` | Batch observation access for maps/recommendations |
| `GET /api/places/` | Imported amenity/transit locations |
| `GET /api/parks/nearby/` | Distances to green-space polygons |
| `GET /api/land-use/` | Zoning context, not historical actual land use |
| `POST /api/transit/commute/` | TTC schedule travel planning for posted coordinates |
| `/api/cpi/*` | CPI data and explicit inflation calculations |
| `POST /api/teacher/ask/` | Tool-using teacher with screen context and chat history |
| `GET /api/mcp-canada/cpi/` | MCP-backed CPI request/cache example |

See `backend/api/views.py` and domain modules/tests for request schemas and validation;
this table is an orientation rather than a complete API contract.

## Data preparation and provenance

`data/official-sources.json` records source files and checksums. `setup_official_data.py`
coordinates downloads, normalization, migration/import validation and backups.
`prepare_official_data.py` produces normalized bundles. `import_dataset` validates and
loads them atomically. `data_inventory` reports the actual local database.

`SourceRelease`, `GeographySet`, `Geography`, `Indicator`, `Observation`, `Place` and
`SourceTableRow` preserve coverage, definitions, availability and source locations.
See [schema](database.md) and [import details](official-data-import.md).

Historical 140 and current 158 boundaries are distinct. A committed geometric crosswalk
supports reviewed derivations in `derived_census.py`: compatible counts can be added,
averages require denominators, medians are not combined. National CPI and regional
CMHC data retain their own geographic coverage. Missing historical cells stay missing.

## AI and privacy boundaries

The frontend sends selected data and score context to the teacher. The Django agent
uses configured Claude/Gemini providers and tools for screen values, MCP data, imported
observations, explicit arithmetic/inflation and supported historical/web evidence.
Model/provider order comes from `TEACHER_MODEL`; absent/unavailable providers are skipped
or fall through according to agent rules. The UI can provide prepared explanations when
live models are unavailable. No API key belongs in a `NEXT_PUBLIC_*` variable except the
intentionally public Mapbox token.

Profile values live in tab session storage; saved neighbourhoods use localStorage.
Selected destination lookup and Mapbox route requests go to Mapbox. Transit destination
coordinates go to Django for routing and are not persisted as personal profile records.
Screen/score context and submitted questions can reach the configured AI provider; users
should not put private addresses or other secrets into chat. SQLite contains official data
and tool caches, not a table of users' personal budgets and destination profiles.

## Tests

Frontend unit/component tests use Vitest; backend tests use Django's test runner.
The evaluation corpus/replay runner is under `backend/api/evals/`. Automated evaluation
passes are limited checks and still require human evidence review. Live evaluation is
explicitly separate and consumes provider quota. Use the commands linked from the README.
