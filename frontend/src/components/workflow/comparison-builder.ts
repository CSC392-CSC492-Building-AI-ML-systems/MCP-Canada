/** Rules for the comparison page: how many places it holds and which value in a row is best.
 * Pure functions, so they can be tested without rendering the table. */

/** Team decision: a comparison opens with 2 places, not the 3 in the original plan. Two is already a
 * meaningful side-by-side, and 3–5 still work (Use cases A–C all compare 3). */
export const MIN_PLACES = 2;
export const MAX_PLACES = 5;
export const FULL_MESSAGE = `You can compare up to ${MAX_PLACES} places. Remove one to add another.`;

/** Adds a place to the comparison, or explains why it can't be added. The list is never changed on an error. */
export function addPlace(ids: string[], id: string): { ids: string[]; error: string | null } {
  if (!id) return { ids, error: "Choose a neighbourhood to add." };
  if (ids.includes(id)) return { ids, error: "That place is already in the comparison." };
  if (ids.length >= MAX_PLACES) return { ids, error: FULL_MESSAGE };
  return { ids: [...ids, id], error: null };
}

/** Whether a higher or lower number is better in a row. */
export type Better = "higher" | "lower";

/** Indexes of the best value in a row. Ties are all marked. Missing values (null) never count as best,
 * and nothing is marked when fewer than two places have a value or when every value is the same,
 * since there is nothing to choose between. */
export function bestIndexes(values: (number | null | undefined)[], better: Better): Set<number> {
  const known = values.flatMap((v, i) => v == null || Number.isNaN(v) ? [] : [{ v, i }]);
  if (known.length < 2) return new Set();
  const target = better === "higher" ? Math.max(...known.map(k => k.v)) : Math.min(...known.map(k => k.v));
  const winners = known.filter(k => k.v === target);
  return winners.length === known.length ? new Set() : new Set(winners.map(k => k.i));
}

/** Label shown in a best cell, so the highlight never relies on colour alone. */
export function bestLabel(best: Set<number>): string {
  return best.size > 1 ? "Tied best" : "Best";
}
