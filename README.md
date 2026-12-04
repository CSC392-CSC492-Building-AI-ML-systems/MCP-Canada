# MCP Canada

A Next.js / React frontend and a Python / Django API. SQLite persistence uses Django models and migrations.

## Requirements

- Node.js 24 LTS recommended (or 20.19+ / 22.13+) and npm. With [nvm](https://github.com/nvm-sh/nvm),
  run `nvm install` in the repository root; it reads `.nvmrc`.
- Python 3.12 (Django 5.2 LTS), installed automatically by [uv](https://docs.astral.sh/uv/).

## Local development

### Start both servers

With Node.js, npm, uv and curl on your PATH, run this from the repository root:

```sh
./scripts/start-all.sh
```

The script installs the versions from `backend/uv.lock` and
`frontend/package-lock.json`, applies Django migrations, and starts both servers.
Once the API responds through Next.js, open http://localhost:3000. Press Ctrl+C
to stop both servers.

If the default ports are in use, run
`BACKEND_PORT=8001 FRONTEND_PORT=3001 ./scripts/start-all.sh`.
The script configures the frontend proxy to use the selected backend port.
Mapbox setup and the optional official data import are described below.

To run the servers separately, use the commands in the next two sections.

### Backend — terminal 1

Install uv once (`curl -LsSf https://astral.sh/uv/install.sh | sh`), then:

```sh
cd backend
uv sync                                   # creates backend/.venv with Python 3.12 from uv.lock
uv run python manage.py migrate
uv run python manage.py runserver 127.0.0.1:8000
```

The `backend/.venv/bin/python …` commands elsewhere in this README still work, since
uv puts the environment in the same place. Without uv, create the environment with
`python3.12 -m venv backend/.venv` and
`backend/.venv/bin/python -m pip install -r backend/requirements.txt`.
CI still installs from `requirements.txt`, so update it alongside `pyproject.toml`
when adding dependencies.

#### Working with uv

Run these from `backend/`.

| Situation | What to do |
| --- | --- |
| You pulled changes to `pyproject.toml` or `uv.lock` | `uv sync` |
| You need a new package | `uv add 'package==x.y.z'`, add the same pin to `requirements.txt`, and commit `pyproject.toml`, `uv.lock` and `requirements.txt` together |
| uv says the lockfile is out of date, or `uv.lock` has a merge conflict | Keep the `pyproject.toml` you want, then run `uv lock` to regenerate `uv.lock` and commit it. Never edit `uv.lock` by hand. |
| `uv lock` keeps failing, or `uv.lock` is badly broken | `rm uv.lock && uv lock && uv sync`, then commit the new `uv.lock`. Indirect dependency versions may change, so rerun the tests. |
| Imports fail, the environment points to a missing Python, or you moved the repository folder | `rm -rf .venv && uv sync` (safe: the environment is rebuilt from `uv.lock`) |

`uv sync` removes packages that are not in `uv.lock`, so install packages with
`uv add`, not `pip install`. `.venv` is never committed; `uv.lock`,
`pyproject.toml` and `.python-version` are.

### Frontend — terminal 2

```sh
cd frontend
cp .env.local.example .env.local   # then add your Mapbox token, see below
npm ci
npm run dev
```

Open http://localhost:3000 (use `localhost`, not your machine's network IP; the dev
server blocks page scripts on other origins). The starter page checks the Django connection.
The API is available directly at http://127.0.0.1:8000/api/health/.
The map explorer is at http://localhost:3000/housing.

### Frontend environment variables

Next.js reads `frontend/.env.local`. This file is ignored by Git, so each developer
creates their own copy from `frontend/.env.local.example`. Restart `npm run dev`
after you change it.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_MAPBOX_TOKEN` | For the map on `/housing` | none | Public Mapbox token for the map and location search |
| `BACKEND_URL` | No | `http://127.0.0.1:8000` | Django address that Next.js forwards `/api/*` requests to |

Next.js forwards `/api/*` requests to Django, so browser requests stay on the
same origin and do not need CORS configuration. Change `BACKEND_URL` only if
Django runs at a different address.

### Mapbox token

The `/housing` page uses [Mapbox GL JS](https://docs.mapbox.com/mapbox-gl-js/) for
the map and the [Search Box API](https://docs.mapbox.com/api/search/search-box/)
for location search. Without a token, the map area on `/housing` shows a setup message; the other pages
still work.

1. Sign in or create a free account at https://account.mapbox.com/.
2. Open **Tokens** (https://account.mapbox.com/access-tokens/) and choose **Create a token**.
3. Name it, for example `mcp-canada-local`. Leave the default public scopes selected.
   Don't add secret scopes. The token must start with `pk.`.
4. Under **URL restrictions**, add `http://localhost:3000`. Add any deployed URLs as well.
   Then a copied token works only on those sites.
5. Create the token, copy it, and paste it into `frontend/.env.local`:

   ```sh
   NEXT_PUBLIC_MAPBOX_TOKEN=pk.your-token-here
   ```

6. Restart `npm run dev` and open http://localhost:3000/housing. You should see a map
   of Toronto with a search box.

The `NEXT_PUBLIC_` prefix means Next.js puts the value in the browser bundle at build
time. Use a public `pk.` token only. Never use a secret `sk.` token. If you change the
token, restart the dev server, or run `npm run build` again for production. Each
search session is billed against the token owner's
[free tier](https://www.mapbox.com/pricing). Use your own token and don't commit it.

**Troubleshooting**

- *"Add NEXT_PUBLIC_MAPBOX_TOKEN…" message*: The variable is missing, or the dev
  server was not restarted. Check that the file is `frontend/.env.local`, not the
  repository root.
- *Blank map or 401/403 errors in the browser console*: The token is wrong, was
  revoked, or its URL restrictions don't include the address in your browser.
  `localhost` and `127.0.0.1` count as different URLs.

## Structure

```text
frontend/
  src/app/          React pages, layout, and CSS (Next.js App Router / TypeScript)
  src/components/   Shared React components (explorer, home, map)
  src/lib/          Client helpers, including Mapbox config and search
  .env.local.example  Template for frontend/.env.local
  next.config.ts    API proxy
backend/
  config/           Django settings, URLs, ASGI / WSGI entry points
  api/              JSON API views, routes, and tests
  manage.py         Django commands
```

## Checks

```sh
backend/.venv/bin/python backend/manage.py check
cd backend && .venv/bin/python manage.py test && cd ..
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```

GitHub Actions runs these checks on every push and pull request
(`.github/workflows/ci.yml`).

After building, `npm start` serves the frontend production build. Django must
still be running for API requests to work.

## Backend settings

Django reads environment variables from the shell, not from `.env` files.
See `backend/.env.example` for names and defaults. For example:

```sh
export DJANGO_DEBUG=false
export DJANGO_SECRET_KEY='your-random-secret'
export DJANGO_ALLOWED_HOSTS='your-domain.example'
```

The defaults and Django development server are intended for local development.
Configure a production ASGI/WSGI server, HTTPS, allowed hosts, and a secret before deployment.

The database MVP uses Django's built-in SQLite backend. No credentials or database
server are needed. See [database setup and imports](docs/database.md). The health
response reports configuration, not database readiness; `manage.py migrate` must
succeed before data queries. Existing comparison input classes remain unchanged.

## Dependency audit

At setup, npm reports five high-severity findings in the development-only
`eslint-config-next` → `fast-glob` → `micromatch` → `braces` dependency chain
([advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)). npm currently offers
no compatible fix; its suggested forced fix downgrades the Next.js lint config to
an older major version. Recheck with `npm audit` when updating dependencies.

## Python MCP server

`backend/mcp_server.py` uses the [official Python MCP SDK](https://py.sdk.modelcontextprotocol.io/v1/),
pinned to the v1 maintenance line. It runs alongside Django as a separate local
**stdio** process. An MCP client launches it on demand; there is no extra port.
No database or API key is required.

The initial read-only tool is `health_check`. It calls the same application
service as `GET /api/health/` and returns:

```json
{"status": "ok", "service": "django", "database": "configured"}
```

It initializes Django directly, so you do not need the Django HTTP server running
to use this tool. This checks application initialization, not HTTP server uptime.
Add future application logic in `backend/api/services.py` and expose it through
explicit `@mcp.tool()` functions in `backend/mcp_server.py`.

Install dependencies using the backend setup commands above. For clients that
accept an `mcpServers` JSON configuration, copy the entry from
`mcp-client.example.json` into the client's configuration and replace both
`/absolute/path/to/MCP-Canada` placeholders with your actual repository path.
The client configuration has not been installed automatically.

To launch manually from the repository root:

```sh
backend/.venv/bin/python backend/mcp_server.py
```

The process waits for MCP protocol input; it is not a browser endpoint or an
interactive terminal. Normally, let your MCP client launch it. Avoid writing
logs to stdout, which is reserved for protocol messages.

Run the protocol integration test:

```sh
backend/.venv/bin/python backend/test_mcp.py
```

This launches the server, initializes a real MCP session, discovers its tools,
and invokes `health_check` without a database or running HTTP server.

## MCP-Canada data server

The backend also acts as an MCP **client** of the separate
[MCP-Canada server](https://github.com/CSC392-CSC492-Building-AI-ML-systems/mcp-canada-server),
which wraps Canadian government APIs (Bank of Canada, Statistics Canada, Toronto
Open Data and more). This is the opposite direction from `backend/mcp_server.py`
above. Django starts MCP-Canada itself on the first request that needs it and keeps
one connection open. Each result is cached in the database together with the source
and timestamp MCP-Canada reports. Only the `/api/mcp-canada/...` endpoints use it;
the rest of the app runs without any of this setup.

Setup, from `backend/` (the variables are also listed in `backend/.env.example`):

```sh
# One-time: download and install the server (can take a minute)
uv tool run --from git+https://github.com/CSC392-CSC492-Building-AI-ML-systems/mcp-canada-server mcp-canada --help

# Every new terminal that runs Django
export MCP_CANADA_COMMAND=uv
export MCP_CANADA_ARGS="tool run --from git+https://github.com/CSC392-CSC492-Building-AI-ML-systems/mcp-canada-server mcp-canada"

# Once, to create the cache table
uv run python manage.py migrate
```

Try it:

```sh
uv run python manage.py mcp_canada_timing   # times a first call, a live call and a cached read
uv run python manage.py runserver 127.0.0.1:8000
```

Then open `http://127.0.0.1:8000/api/mcp-canada/cpi/`. It returns monthly
Canadian CPI (Bank of Canada series V41690973) with a `status`:

- `fresh`: a live result, or a saved copy less than 24 hours old (`from_cache` says which)
- `may_be_outdated`: MCP-Canada failed, so an older saved copy is returned with the `error`
- `unavailable`: MCP-Canada failed and nothing is saved (HTTP 503)

Optional query parameters: `start_date=YYYY-MM-DD` (default `2020-01-01`) and
`refresh=1` to skip the cache. The first call after Django starts takes about
2 seconds while MCP-Canada starts; cached reads take a few milliseconds.

The tests in `backend/api/test_mcp_canada.py` use a small fake server
(`backend/api/fake_mcp_canada_server.py`), so `manage.py test` and CI need
neither the real server nor network access.

## Imported public data

The local database now includes reviewed Census/CMHC/CPI measurements, place
locations, Toronto Police crime rates, City green-space measures and complete
source-table staging. Raw downloads and database files are ignored by Git. To
prepare or update your local database, run this one command after `uv sync`
(on Windows, use `backend\.venv\Scripts\python`):

```sh
backend/.venv/bin/python backend/scripts/setup_official_data.py
```

It fetches and checksum-verifies the pinned raw snapshots, then validates on a
temporary copy before touching your database. It never deletes records, and it
asks before any repair. See [local data setup](docs/local-data-setup.md) for
prerequisites, fresh versus existing databases, and troubleshooting.
[Import details and coverage](docs/official-data-import.md) and the
[loaded data inventory](docs/data-import-status.md) describe the data. Run
`backend/.venv/bin/python backend/manage.py data_inventory` to inspect the actual database.

### Comparing 2021 with earlier Census years

The City published 2001–2016 Census data for its 140 earlier neighbourhoods and 2021 data
for the current 158. Every 2021 neighbourhood lies wholly inside one earlier neighbourhood:
124 are unchanged, and 16 earlier neighbourhoods were split into 34 parts. These links are
committed in `backend/api/data/toronto_158_to_140.json`, so no setup step is needed.

- **Historical 140 boundaries, 2001–2021.** The observations endpoints derive 2021 values per
  request: an unchanged area uses its identical 2021 area; a split area adds counts and
  weights averages by the households they describe (`backend/api/derived_census.py`).
  Medians are not combined. Each derived row includes a `derived` field that explains how it
  was produced.
- **Current 158 boundaries.** Earlier years are shown only for the unchanged areas. A split
  area points to the earlier area that contained it.

The links are built from the boundary geometries. Rebuild them only if the boundary files
change: `cd backend && uv run python manage.py build_boundary_crosswalk`.

## Commute and school travel times

The "To destination 1" and "To destination 2" rows in the comparison table, and the matching tiles
in the neighbourhood panel, show travel times from a central point inside each
neighbourhood to the two destination addresses chosen on `/housing/profile`. The
profile's travel mode picks the router:

- **Walk, Bike, Drive**: the [Mapbox Matrix API](https://docs.mapbox.com/api/navigation/matrix/),
  called from the browser with `NEXT_PUBLIC_MAPBOX_TOKEN`. Driving uses typical
  speeds, not live traffic.
- **Transit**: `POST /api/transit/commute/`, which plans trips over the published
  TTC weekday schedule (`data/raw/ttc-merged.zip`) to arrive by 9:00 AM. Walking to,
  between and from stops is estimated from straight-line distance; real-time delays
  are not modelled. Destinations are posted in the request body and not stored.

Transit needs a schedule index, built once after the official data is downloaded
(about 30 seconds; `scripts/start-all.sh` builds it automatically if it is missing):

```sh
cd backend
uv run python manage.py build_transit_index
```

This writes `data/normalized/ttc-transit-index.pickle` for the busiest Tuesday to Thursday
in the feed. Rebuild it after downloading a newer TTC feed. Without it, transit rows
explain that the index is missing; the rest of the page still works.

Last updated: November 2026

The two destinations can be workplaces, schools, childcare or other regular stops. Each has
its own factor weight; weight 0 excludes it from scores and recommendations while still
showing travel time. Existing saved profiles retain their legacy work/school storage keys.
