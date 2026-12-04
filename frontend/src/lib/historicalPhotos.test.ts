import { expect, it } from "vitest";
import { displayCaptureDate } from "./historicalPhotos";
import { validHistoricalRange } from "./historicalDates";

it("formats published day, month, year and date intervals", () => {
  expect(displayCaptureDate(["1983-08-31", "1983-08-31"])).toMatch(/August.*31.*1983/);
  expect(displayCaptureDate(["1980-05-01", "1980-05-31"])).toBe("May 1980");
  expect(displayCaptureDate(["2010-01-01", "2010-12-31"])).toBe("2010");
  expect(displayCaptureDate(["1980-11-01", "1981-02-28"])).toMatch(/1980.*1981/);
});

it("rejects out-of-scope, reversed and invalid calendar dates", () => {
  for (const range of [
    ["1999-01-01", "2000-12-31"],
    ["2026-01-01", "2027-01-01"],
    ["2003-09-01", "2003-08-31"],
    ["2000-02-30", "2000-05-30"],
  ] as const) expect(validHistoricalRange(range)).toBe(false);
});
