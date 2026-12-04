// @vitest-environment jsdom
// One year choice drives both the map and the details panel. These tests click the real
// timeline and check that the map and the panel always show the same Census year, and
// that a slow answer for an earlier choice never replaces the current one.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PROFILE_KEY, SAVED_KEY } from "../workflow/state";
import type { BoundarySet, ExplorationSelection, NeighbourhoodProfile } from "./types";

// One router for the whole run, as in Next.js; a new one per render would re-run the workspace's loading effect.
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
// The real panel fetches scores, commutes and nearby places; only the profile it is given matters here.
vi.mock("./NeighbourhoodDetailsPanel", async (importOriginal) => ({
  ...await importOriginal<object>(),
  NeighbourhoodDetailsPanel: ({ profile }: { profile: NeighbourhoodProfile }) =>
    createElement("aside", { "data-testid": "panel" }, `${profile.geography.name} ${profile.year}`),
}));
const data = vi.hoisted(() => ({ loadWorkspaceData: vi.fn(), loadProfile: vi.fn() }));
vi.mock("./data", () => data);
const loadRecommendations = vi.hoisted(() => vi.fn());
vi.mock("../workflow/recommendation-data", () => ({ loadRecommendations }));

vi.mock("@/lib/boundaries", () => ({
  loadBoundaries: async (set: string) => set,
  findAtSameLocation: (_source: string, id: string, target: string) => ({
    properties: { geography_id: target === "toronto-140" ? `old-${id}` : id.replace("old-", "") },
  }),
}));

const { ExplorationWorkspace } = await import("./ExplorationWorkspace");

const SETS: BoundarySet[] = [{
  id: "toronto-158", label: "Current 158", years: [2001, 2006, 2011, 2016, 2021],
  neighbourhoods: [{ id: "n1", name: "Annex", code: "1" }, { id: "n2", name: "Casa Loma", code: "2" }],
}];
const profileFor = (geographyId: string, year: number) => ({
  geography: { id: geographyId, name: SETS[0].neighbourhoods.find(n => n.id === geographyId.replace("old-", ""))!.name, code: "1", boundary_set: "toronto-158", boundary_version: "158" },
  year, available_years: SETS[0].years,
}) as unknown as NeighbourhoodProfile;

let container: HTMLDivElement;
let root: Root;
let mapSelections: (ExplorationSelection | null)[];
let changeFromMap: (selection: ExplorationSelection) => void;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/housing/?neighbourhood=n1");
  data.loadWorkspaceData.mockResolvedValue({ catalog: {}, boundary_sets: SETS });
  data.loadProfile.mockImplementation(async (_catalog: unknown, id: string, year: number) => profileFor(id, year));
  mapSelections = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem(SAVED_KEY);
  sessionStorage.removeItem(PROFILE_KEY);
  vi.clearAllMocks();
});

async function renderWorkspace() {
  await act(async () => {
    root.render(createElement(ExplorationWorkspace, {
      renderMap: (selection, onChange, { placesOverlay }) => {
        mapSelections.push(selection);
        changeFromMap = onChange;
        return createElement("div", null, createElement("div", { "data-testid": "map" }, selection ? `${selection.geographyId} ${selection.year}` : "no selection"), placesOverlay);
      },
    }));
  });
}
const text = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)?.textContent;
const yearButton = (year: number) => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Jump to a year"] button')].find(b => b.textContent === String(year))!;
const timelineStatus = () => container.querySelector('[aria-live="polite"]')?.textContent;
async function click(button: HTMLButtonElement) {
  await act(async () => { button.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}

it("starts the map and the panel on the same, latest Census year", async () => {
  await renderWorkspace();
  expect(text("map")).toBe("n1 2021");
  expect(text("panel")).toBe("Annex 2021");
  expect(timelineStatus()).toBe("2021 Census");
});

it("moves the map, the panel and the timeline together when a year is chosen", async () => {
  await renderWorkspace();
  await click(yearButton(2011));
  expect(mapSelections.at(-1)).toEqual({ boundarySetId: "toronto-158", geographyId: "n1", year: 2011 });
  expect(data.loadProfile).toHaveBeenLastCalledWith(expect.anything(), "n1", 2011, expect.any(AbortSignal));
  expect(text("panel")).toBe("Annex 2011");
  expect(timelineStatus()).toBe("2011 Census");
  expect(yearButton(2011).getAttribute("aria-pressed")).toBe("true");
});

it("keeps the chosen year when a neighbourhood is picked on the map", async () => {
  await renderWorkspace();
  await click(yearButton(2006));
  await act(async () => changeFromMap({ boundarySetId: "toronto-158", geographyId: "n2", year: 2006 }));
  expect(text("map")).toBe("n2 2006");
  expect(text("panel")).toBe("Casa Loma 2006");
});

it("ignores a map selection for a year the boundary set does not have", async () => {
  await renderWorkspace();
  await act(async () => changeFromMap({ boundarySetId: "toronto-158", geographyId: "n2", year: 1996 }));
  expect(text("map")).toBe("n1 2021");
  expect(text("panel")).toBe("Annex 2021");
});

it("never shows an earlier year's data after a slow response arrives late", async () => {
  await renderWorkspace();
  let finish2016!: (profile: NeighbourhoodProfile) => void;
  data.loadProfile.mockImplementationOnce((_c: unknown, id: string, year: number) => new Promise(resolve => { finish2016 = () => resolve(profileFor(id, year)); }));
  await click(yearButton(2016));
  // The panel waits rather than showing 2021 numbers under a 2016 timeline.
  expect(text("map")).toBe("n1 2016");
  expect(text("panel")).toBeUndefined();
  await click(yearButton(2011));
  expect(text("panel")).toBe("Annex 2011");
  await act(async () => finish2016(profileFor("n1", 2016)));
  expect(text("map")).toBe("n1 2011");
  expect(text("panel")).toBe("Annex 2011");
});

it("hides the details panel in a photo-only year and preserves the year when the map selection changes", async () => {
  await renderWorkspace();
  await click(yearButton(2000));
  expect(text("map")).toBe("n1 2000");
  expect(text("panel")).toBeUndefined();
  expect(container.querySelector("#explorer-details-content")).toBeNull();
  expect(container.querySelector('[aria-label="Resize neighbourhood details panel"]')).toBeNull();
  expect(data.loadProfile).toHaveBeenCalledTimes(1);
  await act(async () => changeFromMap({ boundarySetId: "toronto-158", geographyId: "n2", year: 2000 }));
  expect(text("map")).toBe("n2 2000");
  await click(yearButton(2006));
  expect(text("panel")).toBe("Casa Loma 2006");
});

it("automatically uses historical boundaries before 2021 and current boundaries from 2021", async () => {
  data.loadWorkspaceData.mockResolvedValue({ catalog: {}, boundary_sets: [...SETS, {
    id: "toronto-140", label: "Historical 140", years: [2001, 2001, 2011],
    neighbourhoods: [{ id: "old-n1", name: "Annex", code: "1" }],
  }] });
  await renderWorkspace();
  expect(container.querySelector('[aria-label="Boundary set"]')).toBeNull();
  expect(text("map")).toBe("n1 2021");
  await click(yearButton(2001));
  expect(mapSelections.at(-1)).toEqual({ boundarySetId: "toronto-140", geographyId: "old-n1", year: 2001 });
  expect(text("panel")).toBe("Annex 2001");
  await click(yearButton(2021));
  expect(mapSelections.at(-1)).toEqual({ boundarySetId: "toronto-158", geographyId: "n1", year: 2021 });
});

it("resizes neighbourhood details with the keyboard", async () => {
  await renderWorkspace();
  const workspace = container.querySelector("main")!;
  const handle = workspace.querySelector('[aria-label="Resize neighbourhood details panel"]')!;
  await act(async () => handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
  expect(workspace.style.getPropertyValue("--requested-details-width")).toBe("240px");
});

it("opens the saved overlay inside the map and previews places without committing the selection", async () => {
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ id: "n2", name: "Casa Loma", year: 2021, boundary: "toronto-158" }]));
  await renderWorkspace();
  await click(container.querySelector('[aria-label="Expand saved places, 1 saved"]')!);
  const mapArea = container.querySelector('[aria-label="Shared exploration map area"]')!;
  const list = mapArea.querySelector('[aria-label="Saved places"]')!;
  const place = list.querySelector('li [aria-pressed="false"]')!;
  // React's onMouseEnter is dispatched from mouseover.
  vi.useFakeTimers();
  try {
    await act(async () => place.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(text("map")).toBe("n1 2021");
    await act(async () => vi.advanceTimersByTime(180));
  } finally {
    vi.useRealTimers();
  }
  expect(place.getAttribute("aria-pressed")).toBe("false");
  expect(text("map")).toBe("n2 2021");
  expect(text("panel")).toBe("Casa Loma 2021");

  await click(list.querySelector('[aria-label="Collapse places list"]')!);
  expect(text("map")).toBe("n1 2021");
  expect(text("panel")).toBe("Annex 2021");
  expect(mapArea.querySelector('[aria-label="Expand saved places, 1 saved"]')).not.toBeNull();
});

it("drags the right divider toward the map and stops resizing after release", async () => {
  await renderWorkspace();
  const workspace = container.querySelector("main")!;
  const details = workspace.querySelector("#explorer-details-content")!.parentElement!;
  vi.spyOn(details, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ width: 320 }));
  const handle = workspace.querySelector<HTMLDivElement>('[aria-label="Resize neighbourhood details panel"]')!;
  handle.setPointerCapture = vi.fn();

  async function pointer(type: string, clientX: number) {
    const event = new MouseEvent(type, { bubbles: true, clientX });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      isPrimary: { value: true },
    });
    await act(async () => handle.dispatchEvent(event));
  }

  await pointer("pointerdown", 700);
  await pointer("pointermove", 660);
  expect(workspace.style.getPropertyValue("--requested-details-width")).toBe("360px");
  await pointer("pointerup", 660);
  await pointer("pointermove", 640);
  expect(workspace.style.getPropertyValue("--requested-details-width")).toBe("360px");
});

it("collapses and reopens details independently of the selected year", async () => {
  await renderWorkspace();
  const toggle = () => container.querySelector<HTMLButtonElement>('[aria-controls="explorer-details-content"]')!;
  const details = () => container.querySelector<HTMLElement>("#explorer-details-content");

  await click(toggle());
  expect(toggle().getAttribute("aria-expanded")).toBe("false");
  expect(details()?.hidden).toBe(true);
  expect(container.querySelector('[aria-label="Resize neighbourhood details panel"]')).toBeNull();

  await click(yearButton(2000));
  expect(details()).toBeNull();
  await click(yearButton(2006));
  expect(details()?.hidden).toBe(true);

  await click(toggle());
  expect(details()?.hidden).toBe(false);
  expect(text("panel")).toBe("Annex 2006");
});

it("switches to recommendations in place and keeps the current map while they load", async () => {
  sessionStorage.setItem(PROFILE_KEY, JSON.stringify({
    version: 1, income: "", rent: "2000", mode: "Transit", work: "", school: "", trip: 30,
    priorities: [], weights: [3, 3, 3, 3, 3, 3], interests: [], notes: "",
  }));
  let finish!: (result: { places: { id: string; name: string; year: number; boundary: string }[]; notice: string }) => void;
  loadRecommendations.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await renderWorkspace();
  await click(yearButton(2006));
  await click(container.querySelector('[aria-label^="Expand saved places"]')!);
  const tab = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Places list"] button')]
    .find(button => button.textContent?.startsWith(label))!;
  const map = container.querySelector('[data-testid="map"]');
  await click(tab("Recommended"));
  expect(container.textContent).toContain("Finding neighbourhoods…");
  expect(text("map")).toBe("n1 2006");
  expect(text("panel")).toBe("Annex 2006");
  await click(tab("Saved"));
  await click(tab("Recommended"));
  expect(loadRecommendations).toHaveBeenCalledTimes(1);
  await act(async () => finish({ places: [{ id: "n2", name: "Casa Loma", year: 2021, boundary: "toronto-158" }], notice: "Recommendations ready" }));
  expect(tab("Recommended").getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('[aria-label="Recommended places"]')?.textContent).toContain("Casa Loma");
  expect(container.querySelector('[data-testid="map"]')).toBe(map);
  expect(text("panel")).toBe("Annex 2006");
  expect(data.loadWorkspaceData).toHaveBeenCalledTimes(1);
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

it("adds the selected place to compare from the map dock", async () => {
  await renderWorkspace();
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === "Add to compare")!;
  await click(button);
  expect(button.textContent).toContain("Added to compare");
  expect(button.disabled).toBe(true);
  expect(container.querySelector('[aria-label="Saved places"]')?.textContent).toContain("Annex");
});
