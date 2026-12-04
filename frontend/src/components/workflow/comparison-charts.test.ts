import { describe, expect, it } from "vitest";
import type { Measurement, NeighbourhoodProfile } from "../explorer/types";
import { formatTick, niceScale, scoreRows, segments, SERIES_COLORS, trendSeries, trendYears } from "./comparison-charts";
import type { Breakdown } from "./scoring";

const m = (value: number | null, reason = ""): Measurement => ({ value: value === null ? null : String(value), status: value === null ? "unavailable" : "observed", reason, source: null });
const none = m(null);
function place(id: string, rows: Record<number, { cost?: number | null; population?: number | null }>): NeighbourhoodProfile {
  const history = Object.entries(rows).map(([year, r]) => ({ year: Number(year), cost: m(r.cost ?? null, r.cost === null ? "Not published for this year" : ""), income: none, burden: none, population: m(r.population ?? null) }));
  return { geography: { id, name: id.toUpperCase(), code: id, boundary_set: "toronto-158", boundary_version: "2021" }, year: 2021,
    available_years: history.map(h => h.year), metrics: history.at(-1)!, history,
    method: { housing: "", comparison: "", income: "", inflation: "", release_selection: "" } };
}

describe("trend chart data", () => {
  it("gives each place a series with its value in each Census year and the measured change", () => {
    const [a] = trendSeries([place("a", { 2011: { population: 20000 }, 2021: { population: 25000 } })], "population", [2011, 2021]);
    expect(a.points.map(p => p.value)).toEqual([20000, 25000]);
    expect(a.change).toMatchObject({ absolute: 5000, percent: 25, major: true });
    expect(a.changeYears).toEqual([2011, 2021]);
  });

  it("reports a missing year as unavailable with its reason, never as zero or an interpolated value", () => {
    const [a] = trendSeries([place("a", { 2006: { cost: 900 }, 2011: { cost: 1000 }, 2016: { cost: null }, 2021: { cost: 1400 } })], "cost", [2006, 2011, 2016, 2021]);
    const gap = a.points.find(p => p.year === 2016)!;
    expect(gap.value).toBeNull();
    expect(gap.reason).toBe("Not published for this year");
    // The line breaks at the gap: two runs, and 2016 is in neither.
    expect(segments(a.points)).toEqual([[{ year: 2006, value: 900 }, { year: 2011, value: 1000 }], [{ year: 2021, value: 1400 }]]);
  });

  it("shows a year one place has and another lacks as a gap for the second place", () => {
    const profiles = [place("a", { 2016: { cost: 1200 }, 2021: { cost: 1500 } }), place("b", { 2021: { cost: 1700 } })];
    const years = trendYears(profiles, [2021]);
    expect(years).toEqual([2016, 2021]);
    const [, b] = trendSeries(profiles, "cost", years);
    expect(b.points[0]).toMatchObject({ year: 2016, value: null });
    expect(b.change).toBeNull(); // one known value: nothing to compare
  });

  it("keeps each place's colour fixed by its position", () => {
    const series = trendSeries(["a", "b", "c"].map(id => place(id, { 2021: { cost: 1 } })), "cost", [2021]);
    expect(series.map(s => s.color)).toEqual(SERIES_COLORS.slice(0, 3));
  });
});

describe("axis scale", () => {
  it("rounds to clean ticks that cover every value", () => {
    const s = niceScale([1180, 2340]);
    expect(s.min).toBeLessThanOrEqual(1180);
    expect(s.max).toBeGreaterThanOrEqual(2340);
    expect(s.ticks).toEqual([1000, 1500, 2000, 2500]);
  });
  it("handles one value or no values without dividing by zero", () => {
    expect(niceScale([500]).max).toBeGreaterThan(niceScale([500]).min);
    expect(niceScale([])).toEqual({ min: 0, max: 1, ticks: [0, 1] });
  });
  it("writes ticks in full under 10,000 and compact above", () => {
    expect(formatTick(1500, true)).toBe("$1,500");
    expect(formatTick(120000, true)).toBe("$120K");
    expect(formatTick(25000, false)).toBe("25K");
  });
});

describe("score chart rows", () => {
  const breakdown = (score: number | null, transit: "scored" | "unavailable"): Breakdown => ({ score, coverage: { used: 1, weighted: 2 }, flags: [], trips: [], factors: [
    { key: "affordability", label: "Affordability", weight: 5, status: "scored", score: 80, detail: "Under budget", method: "" },
    transit === "scored" ? { key: "commute", label: "Commute", weight: 3, status: "scored", score: 40, detail: "35 min", method: "" }
      : { key: "commute", label: "Commute", weight: 3, status: "unavailable", reason: "No travel time" },
    { key: "amenities", label: "Nearby amenities", weight: 0, status: "off" },
  ] as Breakdown["factors"] });
  const profiles = [place("a", { 2021: {} }), place("b", { 2021: {} })];

  it("starts with the match score, then each weighted factor, leaving out factors weighted 0", () => {
    const rows = scoreRows(profiles, [breakdown(70, "scored"), breakdown(80, "unavailable")]);
    expect(rows.map(r => r.label)).toEqual(["Match score", "Affordability", "Commute"]);
    expect(rows[0].bars.map(b => b.value)).toEqual([70, 80]);
  });

  it("gives a factor without data no value instead of a zero bar", () => {
    const commute = scoreRows(profiles, [breakdown(70, "scored"), breakdown(80, "unavailable")])[2];
    expect(commute.bars.map(b => b.value)).toEqual([40, null]);
    expect(commute.bars[1].note).toBe("No travel time");
  });

  it("returns no rows before scores exist (no profile or data still loading)", () => {
    expect(scoreRows(profiles, [null, null])).toEqual([]);
  });
});
