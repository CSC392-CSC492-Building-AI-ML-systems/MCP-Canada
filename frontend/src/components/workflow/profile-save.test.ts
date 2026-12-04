import { expect, it } from "vitest";
import { parseProfile, profileForSave, unresolvedDestinations, DESTINATION_LABELS, destinationSummary, type SearchProfile } from "./state";
import { scoreBreakdown } from "./scoring";
import type { PlaceExtras } from "./comparison-extras";

const work = { lng: -79.38, lat: 43.65 };
const school = { lng: -79.4, lat: 43.66 };
const saved: SearchProfile = { version: 1, income: "72000", rent: "2400", mode: "Transit", work: "100 King St W", school: "UofT",
  trip: 45, priorities: [1, 2], weights: [5, 4, 3, 3, 2, 1], interests: [], notes: "", workPoint: work, schoolPoint: school };

it("accepts a blank rent but still rejects invalid rents", () => {
  expect(parseProfile(JSON.stringify({ ...saved, rent: "" }))).toEqual({ ...saved, rent: "" });
  expect(parseProfile(JSON.stringify({ ...saved, rent: "0" }))).toBeNull();
  expect(parseProfile(JSON.stringify({ ...saved, rent: "abc" }))).toBeNull();
});

it("saves valid fields when another field is invalid, leaving that field out instead of reusing an old value", () => {
  const { profile, held } = profileForSave({ ...saved, income: "-5", trip: 60, weights: [0, 5, 5, 5, 5, 5] });
  expect(held).toEqual(["income"]);
  expect(profile).toMatchObject({ income: "", trip: 60, weights: [0, 5, 5, 5, 5, 5] });
  expect(parseProfile(JSON.stringify(profile))).not.toBeNull();
});

it("saves a cleared rent box as no budget, so the comparison never shows an old budget the form doesn't", () => {
  const cleared = profileForSave({ ...saved, income: "", rent: "", notes: "" });
  expect(cleared.held).toEqual([]);
  expect(cleared.profile).toMatchObject({ income: "", rent: "", notes: "", trip: 45, workPoint: work });
  // An invalid rent is flagged and saved as not provided, never as the last saved budget.
  expect(profileForSave({ ...saved, rent: "0" })).toMatchObject({ held: ["rent"], profile: { rent: "" } });
  expect(profileForSave({ ...saved, rent: "abc" })).toMatchObject({ held: ["rent"], profile: { rent: "" } });
});

it("saves each address exactly as shown: typed text without coordinates until a suggestion is chosen", () => {
  // A new address being typed replaces the old one; it can't be routed until a suggestion is picked.
  const typing = profileForSave({ ...saved, work: "200 Ba", workPoint: null });
  expect(typing.held).toEqual([]);
  expect(typing.profile).toMatchObject({ work: "200 Ba", workPoint: null, school: "UofT", schoolPoint: school });
  expect(unresolvedDestinations(typing.profile)).toEqual(["work"]);
  // Clearing an address removes only that trip.
  expect(profileForSave({ ...saved, work: "", workPoint: null }).profile).toMatchObject({ work: "", workPoint: null, schoolPoint: school });
  // A newly chosen suggestion is saved with its coordinates.
  const next = { lng: -79.5, lat: 43.7 };
  expect(profileForSave({ ...saved, work: "New place", workPoint: next }).profile).toMatchObject({ work: "New place", workPoint: next });
  // A point outside the Toronto area is never saved.
  expect(profileForSave({ ...saved, work: "Ottawa", workPoint: { lng: -75.7, lat: 45.4 } }).profile).toMatchObject({ work: "Ottawa", workPoint: null });
});

it("persists intentional clearing of income, notes and both addresses", () => {
  const filled = { ...saved, notes: "Near a park" };
  const { profile, held } = profileForSave({ ...filled, income: "", notes: "", work: "", workPoint: null, school: "", schoolPoint: null });
  expect(held).toEqual([]);
  expect(profile).toMatchObject({ income: "", notes: "", work: "", workPoint: null, school: "", schoolPoint: null, rent: "2400" });
});

it("is stable once saved, so autosave doesn't loop", () => {
  const draft = { ...saved, rent: "", income: "x", work: "typing", workPoint: null };
  const once = profileForSave(draft).profile;
  expect(profileForSave({ ...draft, ...once, income: "x" }).profile).toEqual(once);
});

const noRanks = { libraries: null, schools: null, groceries: null, transitStops: null, dining: null, errands: null, childcare: null, culturalSpaces: null };
const extras: PlaceExtras = { population: null, childrenPct: null, seniorsPct: null, lowRisePct: null, immigrantPct: null, visibleMinorityPct: null,
  ...noRanks, ranks: { ...noRanks, libraries: 80, schools: 80, groceries: 80, transitStops: 80 }, safety: null, safetyGap: null, parks: null, greenSharePct: null, greenRank: null };

it("leaves a blank rent and a missing work address out of the score instead of counting them as 0", () => {
  const profile = { ...saved, rent: "", workPoint: null, weights: [5, 5, 5, 5, 0, 0] };
  const b = scoreBreakdown(1800, extras, profile, { school: 20 })!;
  const status = Object.fromEntries(b.factors.map(f => [f.key, f.status]));
  expect(status).toMatchObject({ affordability: "unavailable", commute: "unavailable", school: "scored", amenities: "scored" });
  expect(b.coverage).toEqual({ used: 2, weighted: 4 });
  // Only scored factors count: school (100) and amenities (80), equally weighted.
  expect(b.score).toBe(90);
  expect(b.flags).not.toContain("over_budget");
});


it("distinguishes typed address text from destinations that can actually be routed", () => {
  expect(unresolvedDestinations(null)).toEqual([]);
  expect(unresolvedDestinations(saved)).toEqual([]);
  const draft = { ...saved, workPoint: null, schoolPoint: undefined };
  expect(unresolvedDestinations(draft)).toEqual(["work", "school"]);
  expect(unresolvedDestinations({ ...draft, work: "  " })).toEqual(["school"]);
  expect(unresolvedDestinations({ ...draft, schoolPoint: school })).toEqual(["work"]);
  expect(unresolvedDestinations({ ...saved, workPoint: { lng: -75.7, lat: 45.4 } })).toEqual(["work"]);
});


it("keeps legacy saved profiles usable with generic destination labels", () => {
  const restored = parseProfile(JSON.stringify(saved));
  expect(restored).toEqual(saved);
  expect(DESTINATION_LABELS).toEqual({ work: "Destination 1", school: "Destination 2" });
  expect(destinationSummary(restored, "work")).toBe("100 King St W");
  expect(destinationSummary(restored, "school")).toBe("UofT");
  expect(destinationSummary(null, "school")).toBe("Destination 2");
});
