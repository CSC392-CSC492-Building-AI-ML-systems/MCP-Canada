import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommuteResult, Origin, TravelMode } from "@/lib/routing";

const { commuteTimes } = vi.hoisted(() => ({
  commuteTimes: vi.fn(async (mode: TravelMode, origins: Origin[]): Promise<CommuteResult> => ({
    mode, method: "fixture", source: null,
    byId: Object.fromEntries(origins.map(o => [o.id, o.id === "none" ? { minutes: null, reason: "No route" } : { minutes: o.id.length * 10 }])),
  })),
}));
vi.mock("@/lib/routing", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/routing")>()), commuteTimes }));

import { cachedCommuteTimes, commuteTimesCached } from "./commutes";
const origin = (id: string): Origin => ({ id, coordinates: [-79.4, 43.7] });

describe("travel time cache", () => {
  // Braces matter: a function returned from beforeEach is run as a cleanup hook.
  beforeEach(() => { commuteTimes.mockClear(); });

  it("routes a place once, so the details panel can reuse the recommendations page's times", async () => {
    const work = { lng: -79.38, lat: 43.65 };
    expect(cachedCommuteTimes("Transit", work, ["a"])).toBeNull();
    await commuteTimesCached("Transit", [origin("a"), origin("bb")], work);
    expect(commuteTimes).toHaveBeenCalledTimes(1);
    // The panel asks for one place: answered straight from the cache, no new request.
    expect(cachedCommuteTimes("Transit", work, ["bb"])?.byId).toEqual({ bb: { minutes: 20 } });
    await commuteTimesCached("Transit", [origin("bb")], work);
    expect(commuteTimes).toHaveBeenCalledTimes(1);
  });

  it("only routes the places it has not timed yet", async () => {
    const school = { lng: -79.4, lat: 43.66 };
    await commuteTimesCached("Transit", [origin("a")], school);
    const result = await commuteTimesCached("Transit", [origin("a"), origin("ccc")], school);
    expect(commuteTimes).toHaveBeenCalledTimes(2);
    expect(commuteTimes.mock.calls[1][1].map(o => o.id)).toEqual(["ccc"]);
    expect(result.byId).toEqual({ a: { minutes: 10 }, ccc: { minutes: 30 } });
  });

  it("keeps a missing time as missing with its reason, never zero", async () => {
    const dest = { lng: -79.5, lat: 43.7 };
    await commuteTimesCached("Transit", [origin("none")], dest);
    expect(cachedCommuteTimes("Transit", dest, ["none"])?.byId.none).toEqual({ minutes: null, reason: "No route" });
  });

  it("does not share times across travel modes or destinations", async () => {
    const dest = { lng: -79.41, lat: 43.71 };
    await commuteTimesCached("Transit", [origin("a")], dest);
    expect(cachedCommuteTimes("Walk", dest, ["a"])).toBeNull();
    expect(cachedCommuteTimes("Transit", { lng: -79.42, lat: 43.71 }, ["a"])).toBeNull();
  });

  it("returns an empty result, not null, when there is nothing to route", async () => {
    const result = await commuteTimesCached("Drive", [], { lng: -79.44, lat: 43.73 });
    expect(result.byId).toEqual({});
    expect(commuteTimes).not.toHaveBeenCalled();
  });

  it("does not cache a failed request, so it is tried again", async () => {
    const dest = { lng: -79.43, lat: 43.72 };
    commuteTimes.mockRejectedValueOnce(new Error("routing down"));
    await expect(commuteTimesCached("Transit", [origin("a")], dest)).rejects.toThrow("routing down");
    expect(cachedCommuteTimes("Transit", dest, ["a"])).toBeNull();
    await commuteTimesCached("Transit", [origin("a")], dest);
    expect(cachedCommuteTimes("Transit", dest, ["a"])?.byId.a).toEqual({ minutes: 10 });
  });
});
