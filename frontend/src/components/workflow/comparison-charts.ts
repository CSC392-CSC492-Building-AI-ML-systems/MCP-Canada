/** Data for the comparison page's indicator charts. Pure functions, so the charts can be tested
 * without rendering: a missing year stays missing (the line breaks), and a factor without data
 * gets no bar, never a zero-length one. */
import { measuredChange, type Change } from "../explorer/change";
import { measuredNumber } from "../explorer/NeighbourhoodDetailsPanel";
import type { NeighbourhoodProfile } from "../explorer/types";
import type { Breakdown } from "./scoring";

/** One colour per place, in this fixed order (validated for colour-blind separation on the
 * comparison page's surface). Colour follows the place, so removing one never repaints the rest. */
export const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"] as const;

export type TrendMetric = "cost" | "income" | "population";
export const TREND_METRICS: { key: TrendMetric; label: string; short: string; money: boolean }[] = [
  { key: "cost", label: "Average renter shelter cost / month", short: "Shelter cost", money: true },
  { key: "income", label: "Average household income / year", short: "Household income", money: true },
  { key: "population", label: "Population", short: "Population", money: false },
];

export type TrendPoint = { year: number; value: number | null; reason: string };
export type TrendSeries = { id: string; name: string; color: string; points: TrendPoint[]; change: Change | null; changeYears: [number, number] | null };

/** Every Census year in play, so a year one place lacks still shows as a gap for that place. */
export function trendYears(profiles: NeighbourhoodProfile[], extraYears: number[] = []): number[] {
  return [...new Set([...extraYears, ...profiles.flatMap(p => p.history.map(h => h.year))])].sort((a, b) => a - b);
}

/** One series per place. Years without a published value are null with the reason, never filled in. */
export function trendSeries(profiles: NeighbourhoodProfile[], metric: TrendMetric, years: number[]): TrendSeries[] {
  return profiles.map((p, i) => {
    const points = years.map(year => {
      const m = p.history.find(h => h.year === year)?.[metric];
      const value = m ? measuredNumber(m) : null;
      return { year, value, reason: value !== null ? "" : m?.reason || `No ${year} Census value for this area` };
    });
    const known = points.filter(pt => pt.value !== null);
    const first = known[0], last = known.at(-1);
    const change = first && last && first !== last ? measuredChange(first.value, last.value) : null;
    return { id: p.geography.id, name: p.geography.name, color: SERIES_COLORS[i % SERIES_COLORS.length], points,
      change, changeYears: change ? [first!.year, last!.year] : null };
  });
}

/** Runs of consecutive known values. A line is drawn within a run only, so a missing year breaks it. */
export function segments(points: TrendPoint[]): { year: number; value: number }[][] {
  const runs: { year: number; value: number }[][] = [];
  let run: { year: number; value: number }[] = [];
  for (const pt of points) {
    if (pt.value === null) { if (run.length) runs.push(run); run = []; }
    else run.push({ year: pt.year, value: pt.value });
  }
  if (run.length) runs.push(run);
  return runs;
}

/** A rounded axis covering the values: clean step (1, 2, 2.5 or 5 × 10ⁿ) and about `count` ticks. */
export function niceScale(values: number[], count = 4): { min: number; max: number; ticks: number[] } {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { min: 0, max: 1, ticks: [0, 1] };
  let lo = Math.min(...finite), hi = Math.max(...finite);
  if (lo === hi) { const pad = Math.abs(lo) * 0.1 || 1; lo -= pad; hi += pad; }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw)!;
  const min = Math.floor(lo / step) * step, max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + step / 2; t += step) ticks.push(Number(t.toFixed(10)));
  return { min, max, ticks };
}

/** Axis label: in full under 10,000, compact above ($1,500 · $120K · 25K). */
export function formatTick(n: number, money: boolean): string {
  const abs = Math.abs(n);
  const body = abs >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : abs >= 1e4 ? `${+(n / 1e3).toFixed(0)}K` : n.toLocaleString("en-CA");
  return money ? `$${body}` : body;
}

export type ScoreBar = { id: string; name: string; color: string; value: number | null; note: string };
export type ScoreRow = { key: string; label: string; weight: number | null; bars: ScoreBar[] };

/** Rows for the score chart: the overall match score, then each factor the profile weights above 0.
 * Factors switched off (weight 0) are left out; a factor without data for a place has value null. */
export function scoreRows(profiles: NeighbourhoodProfile[], breakdowns: (Breakdown | null)[]): ScoreRow[] {
  if (!breakdowns.some(Boolean)) return [];
  const place = (i: number) => ({ id: profiles[i].geography.id, name: profiles[i].geography.name, color: SERIES_COLORS[i % SERIES_COLORS.length] });
  const overall: ScoreRow = { key: "match", label: "Match score", weight: null, bars: breakdowns.map((b, i) => ({ ...place(i),
    value: b?.score ?? null, note: b?.score == null ? "No weighted factor has data" : `Based on ${b.coverage.used} of ${b.coverage.weighted} factors` })) };
  const template = breakdowns.find(Boolean)!.factors;
  const factors = template.flatMap((f, k) => f.status === "off" ? [] : [{ key: f.key, label: f.label, weight: f.weight,
    bars: breakdowns.map((b, i) => { const row = b?.factors[k];
      return { ...place(i), value: row?.status === "scored" ? row.score : null,
        note: row?.status === "scored" ? row.detail : row?.status === "unavailable" ? row.reason : "Not available" }; }) }]);
  return [overall, ...factors];
}
