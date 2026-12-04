import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CensusTimeline } from "./CensusTimeline";

it("allows annual scrubbing even when Census data is unavailable", () => {
  const html = renderToStaticMarkup(createElement(CensusTimeline, { censusYears: [], year: 2002, onYearChange: () => {} }));
  expect(html).toContain('min="2000"');
  expect(html).toContain('max="2026"');
  expect(html).toContain('step="1"');
  expect(html).toContain('value="2002"');
  expect(html).toContain('aria-valuetext="2002"');
  expect(html).not.toContain('disabled=""');
});

it("marks Census years as shortcuts on the same annual timeline", () => {
  const html = renderToStaticMarkup(createElement(CensusTimeline, { censusYears: [2001, 2006, 2011, 2016], year: 2011, onYearChange: () => {} }));
  expect(html).toContain('value="2011"');
  expect(html).toContain('aria-valuetext="2011 Census"');
  expect(html).toContain(">2006<");
  expect(html).not.toContain(">2021<");
});
