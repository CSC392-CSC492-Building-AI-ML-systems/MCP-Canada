# MCP Canada neighbourhood explorer

Explore Toronto neighbourhoods on a 3D map, compare published Census data over time,
and find neighbourhoods that fit a personal budget and two regular destinations.
The project uses Next.js and React for the frontend, Django for the API, and SQLite
for local data. An optional AI teacher uses Claude/Gemini and the separate MCP-Canada data server.

# Deployed Version

`https://3.97.126.123/`

Please note this is a temp host as we are still waiting for the school server.

# Local Version
## Getting started

Follow the steps below in order. Commands are for **macOS/Linux with bash or zsh**;
run them from the repository root unless a step says otherwise. Windows users should
use WSL for the combined shell script, or the native commands in
[manual setup](docs/running-locally.md#windows-powershell).

**Important:** cloning or running migrations does not import the official datasets.
Git contains the code, source manifest and lockfiles, but not the populated SQLite
database, downloaded data, `.env` files, or API keys.

### 1. Get the code and prerequisite tools

Clone the repository and use **`main`**:

```sh
git clone https://github.com/CSC392-CSC492-Building-AI-ML-systems/MCP-Canada.git
cd MCP-Canada
git switch main
```

If you already have a clean checkout, run `git switch main` followed by
`git pull --ff-only origin main`.
Do not reset or discard local work to update it.

Install these tools once:

| Tool | Requirement | Setup |
|---|---|---|
| Node.js and npm | Node **24** recommended; supported ranges are in `frontend/package.json` | With [nvm](https://github.com/nvm-sh/nvm): `nvm install` then `nvm use` in the repo root (`.nvmrc` specifies 24) |
| uv | Python environment and dependency manager | [Install uv](https://docs.astral.sh/uv/getting-started/installation/); it provisions Python 3.12 for this repo |
| Git, curl, bash | Needed by the clone and combined startup script | Available through your OS/package manager |

Check the terminal can find the tools:

```sh
node --version
npm --version
uv --version
curl --version
```

Allow at least 1 GB of free disk for datasets, dependencies and database backups.
Initial dependency/data/MCP downloads need internet access. Mapbox and live AI/data
services also need internet during use.

### 2. Create local configuration files

Run these **once on a new checkout**. If the files already exist, edit them instead
of copying over your working values.

```sh
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

Open them in your editor and fill in the values below. Keep quotation marks around
values in `backend/.env` when they contain spaces; the startup script sources it as shell configuration.

| File | Variable | What it enables |
|---|---|---|
| `frontend/.env.local` | `NEXT_PUBLIC_MAPBOX_TOKEN` | Map, address suggestions and Mapbox walking/cycling/driving routes. Use a public `pk.` token, never a secret `sk.` token. |
| `backend/.env` | `ANTHROPIC_API_KEY` | Claude AI teacher, first in the default model order |
| `backend/.env` | `GEMINI_API_KEY` | Gemini AI teacher, used when Claude is unavailable or unconfigured |
| `backend/.env` | `MCP_CANADA_COMMAND`, `MCP_CANADA_ARGS` | External Canadian-data tools; example defaults use `uv` |

SQLite needs **no database account or password**. Django's default secret is for
local development only. Without model keys, the interface uses prepared explanations;
without Mapbox, map and address search are unavailable. Imported-data APIs can still run.
Provider keys may have quota/billing limits; no key guarantees unlimited free requests.

You can use your own tokens or tokens shared with you by the project owner. Paste
only the value into the matching variable in your local file, replacing the empty
value or placeholder. You do not need the token's account label (such as “Default
public token”). For example:

`frontend/.env.local`:

```dotenv
NEXT_PUBLIC_MAPBOX_TOKEN="pk.REPLACE_WITH_THE_PROVIDED_PUBLIC_TOKEN"
```

`backend/.env`:

```dotenv
ANTHROPIC_API_KEY="REPLACE_WITH_THE_PROVIDED_CLAUDE_KEY"
GEMINI_API_KEY="REPLACE_WITH_THE_PROVIDED_GEMINI_KEY"
```

These are placeholders, not working credentials. Leave an unavailable provider key
empty (`""`) rather than keeping the placeholder text. Either AI provider can be
configured on its own. When replacing an existing token, edit its assignment rather
than adding a duplicate line. Save the file and restart `./scripts/start-all.sh`.

Actual token values are shared separately and are not included in this repository.
Both local environment files are ignored by Git. Keep shared keys private and use
them within the owner's permitted usage and account limits.

#### Create your own Mapbox token

If a shared token is unavailable, use your own Mapbox account:

1. Sign in or create an account at [Mapbox](https://account.mapbox.com/).
2. Open **Access Tokens** in the account dashboard. A **Default public token** is
   provided; copy its `pk.` value for initial local testing.
3. If your account supports creating additional tokens, create one for this project
   with public map permissions, including `styles:read` and `fonts:read`. Do not add
   secret scopes. Trial accounts may require a payment method to create additional tokens.
4. For a custom token, add URL restrictions for the frontend addresses you use, such
   as `http://localhost:3000` and `http://localhost:3001`. The default public token
   cannot have URL restrictions. Check the account's usage/billing settings.
5. In **`frontend/.env.local`**, replace the existing assignment with:

   ```dotenv
   NEXT_PUBLIC_MAPBOX_TOKEN="pk.PASTE_YOUR_PUBLIC_TOKEN_HERE"
   ```

Copy the value, not the token name. `localhost` and `127.0.0.1` are different origins.
See [Mapbox token management](https://docs.mapbox.com/accounts/guides/tokens/).

#### Create your own Claude API key

1. Sign in or create an account in the [Claude Console](https://platform.claude.com/).
2. Open [API keys](https://platform.claude.com/keys/api-keys) and choose **Create key**.
   Create a Developer API key, not an organization Admin API key. If prompted to
   choose a connection method, select the option to continue with an API key.
3. Name it for this project, select the workspace scope you will use, and choose an
   appropriate expiry. If key creation is disabled, ask the workspace administrator
   for access. Copy the key immediately; the full value is shown only once.
4. Check the Console's billing/usage configuration and available API credit before
   testing. Requests use the key owner's API account and can incur charges.
5. In **`backend/.env`**, replace the empty value with your key:

   ```dotenv
   ANTHROPIC_API_KEY="PASTE_YOUR_CLAUDE_API_KEY_HERE"
   ```

Leave `GEMINI_API_KEY=""` if not using Gemini. Claude can run on its own; Gemini is
an optional fallback. Never put the Claude key in `frontend/.env.local` or any
`NEXT_PUBLIC_*` variable. See [Claude API key setup](https://platform.claude.com/docs/en/get-api-key).

#### Apply and check your environment values

The filenames matter: **`backend/.env`** and **`frontend/.env.local`**, not files
in the repository root and not files ending in `.txt`. Replace the placeholder
between quotes with the complete token. Do not include a token's account label.

After completing the remaining setup steps, start `./scripts/start-all.sh`. If it
is already running, press Ctrl+C and start it again after saving your changes.
The script loads backend variables; Next.js loads the frontend file. Django `manage.py` commands also load `backend/.env` automatically (falling back to
`backend/api/.env` only if the main file is absent); existing shell variables take
precedence. The standalone data-setup script needs custom database variables
exported explicitly as explained below.

Check the map at `/housing/` and try one short AI question after the data/MCP setup
is complete. Mapbox 401/403 errors usually need a token or URL-permission check;
AI authentication/credit errors need the Console's key, expiry, workspace and
usage settings checked. Do not paste complete tokens into error reports.

### 3. Install backend dependencies and prepare the data

Do this **before starting the servers**:

```sh
(cd backend && uv sync --locked)
backend/.venv/bin/python backend/scripts/setup_official_data.py
backend/.venv/bin/python backend/manage.py data_inventory
```

The setup script downloads the source snapshots from the manifest (or their release
mirrors), verifies checksums, normalizes them, applies migrations and validates the
import using a temporary database first. Existing databases are backed up before
updates. It can take several minutes; wait for it to finish successfully. A legacy
encoding repair, if needed, requires an explicit confirmation. Do not accept source
conflicts or change checksums just to make setup pass.

The default database is `backend/db.sqlite3`. If using `DJANGO_DB_PATH` in
`backend/.env`, load it into this terminal **before** the import so the importer and
server use the same database:

```sh
set -a
source backend/.env
set +a
```

The importer does not automatically read `.env`. Fresh databases need no separate
manual migration step when using this setup script. For offline/shared source files,
checksum failures, and repair details, see [local data setup](docs/local-data-setup.md).

### 4. Prepare the external MCP data tools for live AI use

For the full AI demo, run once:

```sh
uv tool run --from git+https://github.com/CSC392-CSC492-Building-AI-ML-systems/mcp-canada-server mcp-canada --help
```

The backend starts this separate server on demand using stdio; do not open another
HTTP port or leave a manual MCP terminal running. The first live request may take
longer. This external Git dependency is separate from the application's lockfiles.
Imported SQLite data and existing cached results remain distinct from live MCP results.

### 5. Start both servers

```sh
./scripts/start-all.sh
```

The script checks tools and ports, loads `backend/.env`, installs locked backend and
frontend dependencies, applies migrations, and builds the TTC schedule index if the
raw feed exists and the index is missing. It starts both servers and checks Django
through the frontend proxy. **It does not download/import the official datasets**;
step 3 is required for populated neighbourhood metrics.

Wait for `Frontend: http://localhost:3000`, then open:

- [Home](http://localhost:3000/)
- [Your profile](http://localhost:3000/housing/profile/)
- [3D map explorer](http://localhost:3000/housing/)
- [Compare neighbourhoods](http://localhost:3000/housing/compare/)
- [Backend health through the frontend](http://localhost:3000/api/health/)

Keep the terminal running. **Ctrl+C stops both servers.** After changing environment
files or backend Python code, stop and rerun the script; Django uses `--noreload`.
Frontend source edits are picked up by Next.js during development.

If a port is occupied:

```sh
BACKEND_PORT=8001 FRONTEND_PORT=3001 ./scripts/start-all.sh
```

Then use `http://localhost:3001`. The script sets the API proxy automatically;
update Mapbox URL permissions for that frontend address. Leave other projects' servers alone.

### 6. Check the demo

1. Open `/api/health/`: expect `status: ok`. This verifies connectivity, **not imported data completeness**.
2. Open `/housing/`, select a neighbourhood and year, and check published data/sources.
3. On `/housing/profile/`, set a budget, choose destination suggestions until **Location found**
   appears, and set each desired travel factor's importance above 0. Either destination can
   be a workplace, school or another regular stop. Return to the map in the **same tab**.
4. Check travel times and score explanations; a time over the limit can correctly score 0/100.
   Weight 0 excludes a factor even when its travel time is available.
5. Add neighbourhoods to compare. For recommendations, submit the profile with a rent budget.
6. Try the AI teacher only if model keys and MCP are configured. Live responses use provider quota.

Missing data stays unavailable, never zero. Census years affect Census metrics, not
historical imagery or current travel/amenity snapshots. CMHC CMA/zone rents are regional
context, not neighbourhood estimates. [Coverage and caveats](docs/data-import-status.md).

## How the repository works

```text
frontend/                 Next.js App Router pages, map UI, profile and shared scoring
backend/config/           Django configuration and root routes
backend/api/              Models, migrations, JSON APIs, imports, routing and AI tools
backend/api/evals/        Evaluation questions, replay/live runner and grading documentation
backend/scripts/          Official data download/normalization/setup tools
scripts/start-all.sh      Combined local startup and readiness check
data/official-sources.json Source manifest with URLs, releases and checksums
data/raw/                 Downloaded snapshots (ignored)
data/normalized/          Generated import bundles and transit index (ignored)
backend/db.sqlite3        Default local database (ignored)
docs/                     Setup, architecture, data and UI documentation
```

The browser calls `/api/*` on Next.js; Next.js forwards those calls to Django.
Django reads imported SQLite records. Shared frontend scoring uses the profile,
reviewed data and travel times to keep sidebar/comparison/recommendation calculations
consistent. The AI teacher uses screen evidence, MCP tools and app-data tools.
See [architecture](docs/architecture.md) for ownership, data flow and endpoint examples.

## Tests and development commands

From the repository root after installing dependencies:

```sh
backend/.venv/bin/python backend/manage.py check
backend/.venv/bin/python backend/manage.py test
(cd frontend && npm run lint)
(cd frontend && npm run typecheck)
(cd frontend && npm test)
(cd frontend && npm run build)
```

Run a production build with the dev server stopped, because both use `frontend/.next`.
`npm start` serves that frontend build; Django must still run separately. Normal
unit tests do not need live provider keys. Live AI evaluation is a separate, quota-using
command: [evaluation guide](backend/api/evals/README.md).

## Troubleshooting and further documentation

| Symptom | First thing to check |
|---|---|
| Site cannot be reached | Startup terminal is still running; look for its first error. Restart if it exited. |
| Unsupported Node / `EBADENGINE` | Use `nvm use` and confirm Node 24 in the same terminal. |
| Port already in use | Choose free ports as shown above. |
| Map missing or Mapbox 401/403 | Public token, correct file, permitted browser URL; restart after changes. |
| Empty metrics or catalogue | Finish data setup and run `data_inventory`; check the database path. |
| Travel time missing | Select an address suggestion; typing text alone is not a resolved destination. |
| Transit index missing | Run `backend/.venv/bin/python backend/manage.py build_transit_index` after data setup. |
| Factor ignored | Its importance is 0; change it in the profile. |
| AI gives prepared answers / rate errors | Check provider keys, model configuration and quota; check MCP setup. |
| Source checksum mismatch | Follow the data guide; request the pinned raw snapshot from the team. |
| Next.js exits on an upgrade notice | Read the terminal notice; retry startup if instructed, and track the dependency upgrade separately. |

- [Local setup checklist](docs/setup-checklist.md)
- [Manual startup, environment loading, Windows and script reference](docs/running-locally.md)
- [Architecture and feature ownership](docs/architecture.md)
- [Data setup and offline files](docs/local-data-setup.md)
- [Database schema and comparison rules](docs/database.md)
- [Advanced official imports](docs/official-data-import.md)
- [Snapshot data inventory and limitations](docs/data-import-status.md)
- [Map and workspace behavior](docs/housing-workspace.md)
- [Frontend implementation](docs/housing-panel-frontend.md)

The development server and default settings are for local testing. Deployments need
separate production configuration. Dependency audit output depends on the checked-out
lockfile; run `npm audit` to inspect it rather than relying on a historical count.
