# End-to-end tests

Browser tests for the main user flows, using [Playwright](https://playwright.dev).
They run against the real app and data, so they are not part of `npm test` or CI.

| Test | Flow |
|---|---|
| `use-case-a.spec.ts` | Use case A: fill in the profile, get recommendations, open one, compare 3, ask the AI teacher |

## Run

1. Start the backend with data loaded (see the main README, "Backend — terminal 1").
2. One time only, download the test browser: `npx playwright install chromium`
3. From `frontend/`: `npm run test:e2e`

Playwright starts `npm run dev` if nothing is running on port 3000, or reuses the server you
already have. To test another address, set `E2E_BASE_URL`, e.g. `E2E_BASE_URL=http://localhost:3001`.

Work and school addresses are left blank so the test doesn't depend on Mapbox. Without an AI key,
the teacher answers with a prepared explanation, and the test still passes.

On a failure, `npx playwright show-report` opens the report with a screenshot and trace.

**Fails within seconds with `ERR_CONNECTION_REFUSED`?** Next.js 16.4.2's `next dev` sometimes stops
right after starting to print a security upgrade notice (`[WebServer] Your version of Next.js is
affected…`). Run the test again and it starts normally. Starting `npm run dev` yourself first, then
running the test, avoids the problem.
