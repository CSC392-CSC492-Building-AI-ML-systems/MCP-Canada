import { afterEach, expect, it, vi } from "vitest";
import { loadCostRows, loadTripTimes } from "./recommendation-data";
import type { Catalog } from "../explorer/data";
const routing = vi.hoisted(() => ({ commuteTimes: vi.fn(), neighbourhoodOrigins: vi.fn() }));
vi.mock("@/lib/routing", async original => ({ ...await original<object>(), commuteTimes: routing.commuteTimes }));
// Keep the real travel-time cache (it calls the mocked `commuteTimes` above); only the boundary lookup is faked.
vi.mock("./commutes", async original => ({ ...await original<object>(), neighbourhoodOrigins: routing.neighbourhoodOrigins }));
const catalog: Catalog = {
  sources: [{ id: "census-2021-reviewed", title: "Test", publisher: "Test", url: "https://example.org", coverage: "Test" }],
  indicators: [], geographies: [{ id: "toronto-158-2", name: "Test place", code: "2", geography_set_id: "toronto-158", geography_set__kind: "neighbourhood", geography_set__version: "158" }],
};
afterEach(() => vi.unstubAllGlobals());
it("uses existing observations when the optional batch endpoint is absent", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response("Not found", { status: 404 })).mockResolvedValueOnce(new Response(JSON.stringify({ observations: [{ census_year: 2021, period: "annual", value: "1200", status: "observed", source_locator: "fixture" }] })));
  vi.stubGlobal("fetch", fetcher);
  const rows = await loadCostRows(catalog);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ geography_id: "toronto-158-2", name: "Test place", value: "1200" });
  const url = new URL(fetcher.mock.calls[1][0], "http://localhost");
  expect(url.pathname).toBe("/api/observations/");
  expect(url.searchParams.get("source_id")).toBe("census-2021-reviewed");
  expect(url.searchParams.get("indicator_id")).toBe("census-2021-row-381");
});
it("does not turn ambiguous observations into recommendation data", async () => {
  const duplicate = { census_year: 2021, period: "annual", value: "1200", status: "observed", source_locator: "fixture" };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("", { status: 404 })).mockResolvedValueOnce(new Response(JSON.stringify({ observations: [duplicate, duplicate] }))));
  expect(await loadCostRows(catalog)).toEqual([]);
});

it("uses the batch endpoint when available and requests the reviewed boundary set", async () => {
  const rows = [{ geography_id: "toronto-158-2", name: "Test place", value: "1200", status: "observed", census_year: 2021, source_locator: "fixture" }];
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ observations: rows })));
  vi.stubGlobal("fetch", fetcher);

  await expect(loadCostRows(catalog)).resolves.toEqual(rows);

  const url = new URL(fetcher.mock.calls[0][0], "http://localhost");
  expect(url.pathname).toBe("/api/observations/batch/");
  expect(url.searchParams.get("geography_set_id")).toBe("toronto-158");
});

it("fails clearly when a batch request fails instead of masking the error", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));

  await expect(loadCostRows(catalog)).rejects.toThrow("Could not load housing benchmarks.");
});

it("requires exactly one reviewed 2021 release before making requests", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);

  await expect(loadCostRows({
    ...catalog,
    sources: [...catalog.sources, { ...catalog.sources[0], id: "census-2021-other" }],
  })).rejects.toThrow("A unique reviewed 2021 Census release is required.");
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps only unique annual 2021 observations in the fallback path", async () => {
  const secondPlace = { ...catalog.geographies[0], id: "toronto-158-3", name: "Second place", code: "3" };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response("", { status: 404 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ observations: [
      { census_year: 2021, period: "annual", value: "1200", status: "observed", source_locator: "annual" },
      { census_year: 2021, period: "monthly", value: "100", status: "observed", source_locator: "monthly" },
      { census_year: 2016, period: "annual", value: "900", status: "observed", source_locator: "older" },
    ] })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ observations: [
      { census_year: 2021, period: "annual", value: "1300", status: "observed", source_locator: "duplicate-a" },
      { census_year: 2021, period: "annual", value: "1400", status: "observed", source_locator: "duplicate-b" },
    ] })));
  vi.stubGlobal("fetch", fetcher);

  const rows = await loadCostRows({
    ...catalog,
    geographies: [...catalog.geographies, secondPlace],
  });

  expect(rows).toEqual([{
    geography_id: "toronto-158-2",
    name: "Test place",
    census_year: 2021,
    period: "annual",
    value: "1200",
    status: "observed",
    source_locator: "annual",
  }]);
});

it("reports a fallback request failure instead of returning partial recommendations", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response("", { status: 404 }))
    .mockResolvedValueOnce(new Response("", { status: 503 })));

  await expect(loadCostRows(catalog)).rejects.toThrow("Could not load housing benchmarks.");
});


it("routes both generic destinations separately using existing profile coordinate keys", async () => {
  routing.commuteTimes.mockReset();
  routing.neighbourhoodOrigins.mockResolvedValue([{ id: "n1", coordinates: [-79.4, 43.7] }]);
  routing.commuteTimes.mockResolvedValueOnce({ byId: { n1: { minutes: 18 } } })
    .mockResolvedValueOnce({ byId: { n1: { minutes: 37 } } });
  const profile = { version: 1 as const, income: "", rent: "2000", mode: "Transit", work: "First workplace", school: "Second workplace",
    workPoint: { lng: -79.38, lat: 43.65 }, schoolPoint: { lng: -79.45, lat: 43.68 }, trip: 30,
    priorities: [], weights: [0, 3, 3, 0, 0, 0], interests: [], notes: "" };
  const result = await loadTripTimes(["n1"], profile);
  expect(result).toEqual({ n1: { work: 18, school: 37 } });
  expect(routing.commuteTimes.mock.calls.map(call => call[2])).toEqual([[-79.38, 43.65], [-79.45, 43.68]]);
  expect(routing.neighbourhoodOrigins).toHaveBeenCalledWith([{ id: "n1", boundarySetId: "toronto-158" }]);
});

it("can route destination 2 alone without inventing a destination 1 travel time", async () => {
  routing.commuteTimes.mockReset();
  routing.neighbourhoodOrigins.mockResolvedValue([{ id: "n1", coordinates: [-79.4, 43.7] }]);
  routing.commuteTimes.mockResolvedValue({ byId: { n1: { minutes: null } } });
  const profile = { version: 1 as const, income: "", rent: "2000", mode: "Walk", work: "", school: "Second workplace",
    workPoint: null, schoolPoint: { lng: -79.45, lat: 43.68 }, trip: 30,
    priorities: [], weights: [0, 3, 3, 0, 0, 0], interests: [], notes: "" };
  expect(await loadTripTimes(["n1"], profile)).toEqual({ n1: { school: null } });
  expect(routing.commuteTimes).toHaveBeenCalledTimes(1);
  expect(routing.commuteTimes.mock.calls[0][0]).toBe("Walk");
});
