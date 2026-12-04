export const FIRST_HISTORY_YEAR = 2000;
export const LAST_HISTORY_YEAR = 2026;

export const HISTORY_YEARS = Array.from(
  { length: LAST_HISTORY_YEAR - FIRST_HISTORY_YEAR + 1 },
  (_, index) => FIRST_HISTORY_YEAR + index,
);

export const FIRST_HISTORY_DATE = `${FIRST_HISTORY_YEAR}-01-01`;
export const LAST_HISTORY_DATE = `${LAST_HISTORY_YEAR}-12-31`;

export type HistoricalDateRange = readonly [from: string, to: string];

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < FIRST_HISTORY_DATE || value > LAST_HISTORY_DATE) return false;
  const day = new Date(value);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function validHistoricalRange([from, to]: HistoricalDateRange) {
  return validDate(from) && validDate(to) && from <= to;
}
