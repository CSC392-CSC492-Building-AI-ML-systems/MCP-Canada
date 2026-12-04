# Local setup checklist

Follow the [Getting started guide](../README.md#getting-started) first. Use this list
to confirm a fresh local installation is ready.

## Before starting

- Clone `main` and install Node 24, npm, uv, Git, curl and bash.
- Copy both environment examples once. If local files already exist, edit them
  instead of overwriting working configuration.
- Paste your own tokens, or tokens shared with you separately, into the matching
  variables. Include the public Mapbox token value, not its account label. Leave
  unused AI provider keys empty. Never commit local environment files.
- If no token was shared, follow [Mapbox token creation](../README.md#create-your-own-mapbox-token)
  and [Claude key creation](../README.md#create-your-own-claude-api-key).
- Confirm the Mapbox token permits the frontend URL you will open. If a shared
  token returns 403, ask its owner to check permissions and URL restrictions.
- Install the locked backend dependencies and run official data setup. For offline
  use, copy the pinned raw snapshots into `data/raw/` before using `--offline`.
- Prepare the external MCP server if using live AI data tools.

## Verify the installation

1. Run `data_inventory` and confirm imported source records are present. A fresh
   clone does not include the database or downloaded datasets.
2. Start both servers and wait for the printed URLs. `/api/health/` should return
   `status: ok`; this checks connectivity, not data completeness.
3. Open the map, select a neighbourhood/year, and check its values and sources.
4. Enter destination addresses and select suggestions until Location found appears.
   Confirm they survive reload in the same tab and show times when routes exist.
5. Set travel-factor importance above 0 if those trips should affect scores and
   recommendations. Weight 0 excludes a factor without hiding its travel time.
6. Add places to compare and submit a profile to view recommendations.
7. Try live AI only when configured. Provider requests consume quota; the full live
   evaluation suite is separate from an ordinary smoke test.
8. Stop both servers with Ctrl+C. Restart after changing environment files.

If a check fails, use the [troubleshooting table](../README.md#troubleshooting-and-further-documentation)
and [manual setup guide](running-locally.md). Keep the terminal's first error message;
redact token values before sharing diagnostics. Do not change source checksums to
hide a failed data download.
