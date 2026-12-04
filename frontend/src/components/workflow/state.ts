import type { ExplorerPlace } from "../explorer/PlacesSidebar";
export type SearchProfile = {
  version: 1; income: string; rent: string; mode: string;
  work: string; school: string; trip: number; priorities: number[]; weights: number[];
  interests: string[]; notes: string; bedrooms?: string;
  /** Coordinates of the two chosen destinations. Legacy work/school keys keep existing saved profiles compatible. */
  workPoint?: GeoPoint | null; schoolPoint?: GeoPoint | null;
};
export type GeoPoint = { lng: number; lat: number };
/** Destinations are accepted in the Greater Toronto Area only. */
export function isGeoPoint(value: unknown): value is GeoPoint {
  const p = value as GeoPoint | null;
  return !!p && typeof p === "object" && Number.isFinite(p.lng) && Number.isFinite(p.lat)
    && p.lat >= 43.4 && p.lat <= 44.05 && p.lng >= -79.9 && p.lng <= -78.9;
}
/** Typed destinations still need a suggestion with valid coordinates before routing. */
export function unresolvedDestinations(profile: SearchProfile | null): ("work" | "school")[] {
  if (!profile) return [];
  return (["work", "school"] as const).filter(trip => profile[trip].trim() && !isGeoPoint(profile[`${trip}Point`]));
}
/** UI labels for the two regular destinations; storage keys stay compatible with existing profiles. */
export const DESTINATION_LABELS = { work: "Destination 1", school: "Destination 2" } as const;
export function destinationSummary(profile: SearchProfile | null, trip: keyof typeof DESTINATION_LABELS): string {
  return profile?.[trip].trim() || DESTINATION_LABELS[trip];
}
/** Lifestyle priorities; a profile stores up to three of these by index. */
export const LIFESTYLE_OPTIONS = [
  "Family-friendly", "Transit access", "Parks & green space", "Restaurants & nightlife",
  "Quiet & residential", "Cultural community", "Walkable errands", "Good school access",
] as const;
export const PROFILE_KEY = "mcp-canada-profile-v1";
export const SAVED_KEY = "mcp-canada-saved-housing";
export const RECOMMENDED_KEY = "mcp-canada-recommended-v1";
export function parseProfile(raw: string | null): SearchProfile | null {
  try {
    const p = JSON.parse(raw ?? "null");
    if (!p || p.version !== 1 || !["income", "rent", "mode", "work", "school", "notes"].every(k => typeof p[k] === "string")) return null;
    if (p.bedrooms !== undefined && typeof p.bedrooms !== "string") return null;
    // Rent and income may be blank (not provided yet); scoring then leaves affordability out instead of counting it as 0.
    if (!blankOrPositive(p.rent) || !blankOrPositive(p.income)) return null;
    if (!validTrip(p.trip) || !validPriorities(p.priorities)) return null;
    if (!validWeights(p.weights) || !Array.isArray(p.interests) || !p.interests.every((s: unknown) => typeof s === "string")) return null;
    if ([p.workPoint, p.schoolPoint].some(point => point != null && !isGeoPoint(point))) return null;
    return p;
  } catch { return null; }
}
const blankOrPositive = (value: string) => !value.trim() || (Number.isFinite(Number(value)) && Number(value) > 0);
const validTrip = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 120;
const validPriorities = (list: unknown) => Array.isArray(list) && list.length <= 3 && list.every(n => Number.isInteger(n) && n >= 0 && n < 8);
const validWeights = (list: unknown) => Array.isArray(list) && list.length === 6 && list.every(n => Number.isInteger(n) && n >= 0 && n <= 5);

/** Profile fields whose current input is invalid, so they are saved as not provided until fixed. */
export type HeldField = "rent" | "income" | "trip" | "priorities" | "weights";
/** What autosave stores for a form draft. The stored profile always matches what the form shows, so
 * every page that reads it (comparison, map, details panel) agrees with the profile page: valid fields
 * are saved as entered, blank fields as blank, and an invalid field as not provided (blank or the
 * default), never as an older value the form no longer shows. An address is only routable once a
 * suggestion with coordinates is chosen; typed text alone is saved without coordinates. */
export function profileForSave(draft: SearchProfile): { profile: SearchProfile; held: HeldField[] } {
  const held: HeldField[] = [];
  function check<T>(field: HeldField, value: T, ok: boolean, fallback: T): T {
    if (ok) return value;
    held.push(field);
    return fallback;
  }
  const point = (p: GeoPoint | null | undefined) => isGeoPoint(p) ? p : null;
  const profile: SearchProfile = {
    version: 1,
    income: check("income", draft.income, blankOrPositive(draft.income), ""),
    rent: check("rent", draft.rent, blankOrPositive(draft.rent), ""),
    mode: draft.mode,
    work: draft.work,
    school: draft.school,
    trip: check("trip", draft.trip, validTrip(draft.trip), 30),
    priorities: check("priorities", draft.priorities, validPriorities(draft.priorities), []),
    weights: check("weights", draft.weights, validWeights(draft.weights), [3, 3, 3, 3, 3, 3]),
    interests: draft.interests.filter(s => typeof s === "string"),
    notes: draft.notes,
    workPoint: point(draft.workPoint),
    schoolPoint: point(draft.schoolPoint),
  };
  return { profile, held };
}
export function parsePlaces(raw: string | null): ExplorerPlace[] {
  try {
    const data: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(data)) return [];
    const seen = new Set<string>();
    return data.filter((p): p is ExplorerPlace => {
      if (!p || typeof p.id !== "string" || typeof p.name !== "string" || !Number.isInteger(p.year) || !["toronto-140", "toronto-158"].includes(p.boundary) || seen.has(p.id)) return false;
      seen.add(p.id); return true;
    }).slice(0, 5);
  } catch { return []; }
}
export function readProfile() {
  try { return parseProfile(readSession(PROFILE_KEY)); } catch { return null; }
}
export function comparisonHref(places: ExplorerPlace[], from: "saved" | "recommended" = "saved") {
  const params = new URLSearchParams({ from, places: [...new Set(places.map(p => p.id))].slice(0, 5).join(",") });
  return `/housing/compare/?${params}`;
}
/** Only same-site comparison pages are accepted as a place to return to after editing the profile. */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/housing/compare") || value.startsWith("//") || value.includes("\\")) return null;
  return value;
}
/** Link to the profile page that remembers which comparison to return to. */
export function profileHref(returnTo?: string | null) {
  const safe = safeReturnTo(returnTo);
  return safe ? `/housing/profile/?${new URLSearchParams({ returnTo: safe })}` : "/housing/profile/";
}
export function explorerHref(selection: { geographyId: string; year: number } | null, across = false) {
  const params = new URLSearchParams();
  if (selection) { params.set("neighbourhood", selection.geographyId); params.set("year", String(selection.year)); }
  return `/housing/${across ? "across-time/" : ""}${params.size ? `?${params}` : ""}`;
}

const sessionMemory = new Map<string, string | null>();
export function readSession(key: string): string | null {
  if (sessionMemory.has(key)) return sessionMemory.get(key) ?? null;
  try { return sessionStorage.getItem(key); } catch { return null; }
}
export function writeSession(key: string, value: string) {
  sessionMemory.set(key, value);
  try { sessionStorage.setItem(key, value); } catch { /* Memory retains the flow for this tab. */ }
  window.dispatchEvent(new Event("explorer-session-change"));
}
export function removeSession(key: string) {
  sessionMemory.set(key, null);
  try { sessionStorage.removeItem(key); } catch { /* Storage may be blocked. */ }
  window.dispatchEvent(new Event("explorer-session-change"));
}
export function clearProfile() {
  sessionMemory.set(PROFILE_KEY, null);
  sessionMemory.set(RECOMMENDED_KEY, null);
  try { sessionStorage.removeItem(PROFILE_KEY); sessionStorage.removeItem(RECOMMENDED_KEY); } catch { /* Storage may be blocked. */ }
  window.dispatchEvent(new Event("explorer-session-change"));
}
export function subscribeSession(callback: () => void) {
  window.addEventListener("explorer-session-change", callback);
  window.addEventListener("storage", callback);
  return () => { window.removeEventListener("explorer-session-change", callback); window.removeEventListener("storage", callback); };
}

let savedMemory: string | null = null;
let savedVolatile = false;
export function readSavedRaw(): string {
  if (savedVolatile) return savedMemory ?? "[]";
  try { return localStorage.getItem(SAVED_KEY) ?? savedMemory ?? "[]"; } catch { return savedMemory ?? "[]"; }
}
export function subscribeSaved(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("saved-housing-change", callback);
  return () => { window.removeEventListener("storage", callback); window.removeEventListener("saved-housing-change", callback); };
}
export function writeSaved(places: ExplorerPlace[]): boolean {
  const value = JSON.stringify(parsePlaces(JSON.stringify(places)));
  savedMemory = value;
  let persisted = true;
  try { localStorage.setItem(SAVED_KEY, value); } catch { persisted = false; }
  savedVolatile = !persisted;
  window.dispatchEvent(new Event("saved-housing-change"));
  return persisted;
}
