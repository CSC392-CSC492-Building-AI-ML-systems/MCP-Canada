// @vitest-environment jsdom
// The map's population shading follows the year on the timeline: it asks for the new
// year's numbers and never colours the map with the previous year's while they load.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HistoricalDataset } from "@/lib/historicalImagery";
import type { Shading } from "@/lib/shading";
import type { PopulationLayer } from "@/lib/population";

const seen = vi.hoisted(() => ({ shading: [] as (Shading | null | undefined)[], aerial: undefined as number | undefined }));
vi.mock("./MapView", () => ({
  default: ({ shading, historicalDataset }: { shading?: Shading | null; historicalDataset?: HistoricalDataset }) => {
    seen.shading.push(shading);
    seen.aerial = historicalDataset?.year;
    return null;
  },
}));
vi.mock("./LocationSearch", () => ({ default: () => null }));
vi.mock("@/lib/mapbox", async (importOriginal) => ({ ...await importOriginal<object>(), MAPBOX_TOKEN: "test-token" }));
vi.mock("@/lib/boundaries", async (importOriginal) => ({
  ...await importOriginal<object>(),
  loadBoundaries: async () => ({ type: "FeatureCollection", features: [] }),
}));
const population = vi.hoisted(() => ({ loadPopulation: vi.fn() }));
vi.mock("@/lib/population", async (importOriginal) => ({ ...await importOriginal<object>(), loadPopulation: population.loadPopulation }));

const { default: HousingMap } = await import("./HousingMap");

const layerFor = (year: number): PopulationLayer => ({ year, values: { n1: year * 10 }, source: { title: `Census ${year}`, publisher: "Statistics Canada" } });
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/housing/");
  try { localStorage.clear(); } catch { /* Preferences fall back to memory. */ }
  seen.shading = [];
  population.loadPopulation.mockImplementation(async (_set: string, year: number) => layerFor(year));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function showYear(year: number, hasCensus = true, overlays: { placesExpanded?: boolean; onCollapsePlaces?: () => void } = {}) {
  await act(async () => {
    root.render(createElement(HousingMap, { selection: { boundarySetId: "toronto-158", geographyId: "n1", year }, timelineYear: year, hasCensus, onSelectionChange: () => {}, ...overlays }));
  });
}
const latest = () => seen.shading.at(-1);
const legend = () => container.querySelector('[aria-label="Map legend"]')?.textContent ?? "";

it("shades the map with the year on the timeline and names it in the legend", async () => {
  await showYear(2021);
  expect(population.loadPopulation).toHaveBeenLastCalledWith("toronto-158", 2021, expect.any(AbortSignal));
  expect(latest()?.values).toEqual({ n1: 20210 });
  expect(legend()).toContain("Population, 2021");
});

it("switches the shading and the legend when the year changes", async () => {
  await showYear(2021);
  await showYear(2011);
  expect(population.loadPopulation).toHaveBeenLastCalledWith("toronto-158", 2011, expect.any(AbortSignal));
  expect(latest()?.values).toEqual({ n1: 20110 });
  expect(legend()).toContain("Population, 2011");
  expect(legend()).not.toContain("2021");
});

it("shows no shading, rather than the previous year's, while the new year loads", async () => {
  await showYear(2021);
  let finish!: () => void;
  population.loadPopulation.mockImplementationOnce((_set: string, year: number) => new Promise(resolve => { finish = () => resolve(layerFor(year)); }));
  await showYear(2016);
  expect(latest()).toBeNull();
  expect(legend()).toContain("Loading population");
  await act(async () => finish());
  expect(latest()?.values).toEqual({ n1: 20160 });
});

it("allows one imagery or overlay selection at a time and falls back for a missing year", async () => {
  await showYear(2021);
  expect(seen.aerial).toBeUndefined();
  await act(async () => container.querySelector<HTMLButtonElement>("button[aria-controls]")!.click());
  const layers = [...container.querySelectorAll<HTMLLabelElement>('[aria-label="Map layers"] label')];
  const aerialIndex = layers.findIndex(label => label.textContent?.startsWith("Aerial imagery"));
  expect(layers[aerialIndex + 1].textContent).toMatch(/^Population/);
  await act(async () => layers[aerialIndex].querySelector("input")!.click());
  expect(seen.aerial).toBe(2021);
  expect(latest()).toBeNull();
  expect(layers[aerialIndex + 1].querySelector("input")!.checked).toBe(false);

  await showYear(2001);
  expect(seen.aerial).toBe(2003);
  expect(legend()).toContain("Showing 2003 imagery for the 2001 timeline year.");
  await showYear(2006);
  expect(seen.aerial).toBe(2005);
  expect(legend()).toContain("Showing 2005 imagery for the 2006 timeline year.");

  await showYear(2000, false);
  expect(seen.aerial).toBe(2003);
  expect(latest()).toBeNull();
  expect(population.loadPopulation).toHaveBeenCalledTimes(1);
  expect(legend()).toContain("Showing 2003 imagery for the 2000 timeline year.");

  await showYear(2009, false);
  expect(seen.aerial).toBe(2009);
  await showYear(2021);
  await act(async () => layers[aerialIndex + 1].querySelector("input")!.click());
  expect(seen.aerial).toBeUndefined();
  expect(layers[aerialIndex].querySelector("input")!.checked).toBe(false);
  expect(latest()?.values).toEqual({ n1: 20210 });
});

it("keeps the legend collapsed while the places card is open on a narrow map", async () => {
  const collapsePlaces = vi.fn();
  await showYear(2021, true, { placesExpanded: true, onCollapsePlaces: collapsePlaces });
  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Map legend"] button')!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(legend()).not.toContain("Population, 2021");

  await act(async () => toggle.click());
  expect(collapsePlaces).toHaveBeenCalledTimes(1);
  await showYear(2021);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(legend()).toContain("Population, 2021");
});

it("reopens the legend after a layer changes", async () => {
  await showYear(2021);
  const toggle = () => container.querySelector<HTMLButtonElement>('[aria-label="Map legend"] button')!;
  await act(async () => toggle().click());
  expect(toggle().getAttribute("aria-expanded")).toBe("false");

  await act(async () => container.querySelector<HTMLButtonElement>("button[aria-controls]")!.click());
  const aerial = [...container.querySelectorAll<HTMLLabelElement>('[aria-label="Map layers"] label')]
    .find(label => label.textContent?.startsWith("Aerial imagery"))!;
  await act(async () => aerial.querySelector("input")!.click());

  expect(toggle().getAttribute("aria-expanded")).toBe("true");
  expect(legend()).toContain("2021 · Aerial imagery");
});
