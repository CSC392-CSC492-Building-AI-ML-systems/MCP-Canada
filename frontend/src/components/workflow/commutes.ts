"use client";
/** Commute and school travel times for neighbourhoods, from the destinations in the user's profile. */
import { useEffect, useState } from "react";
import { loadBoundaries, representativePoint, type Boundaries } from "@/lib/boundaries";
import { commuteTimes, isTravelMode, type Commute, type CommuteResult, type Origin, type TravelMode } from "@/lib/routing";
import type { GeoPoint, SearchProfile } from "./state";

export type Trip = "work" | "school";
export type TripState =
  | { status: "no-destination" } | { status: "loading" }
  | { status: "ready"; result: CommuteResult } | { status: "error"; message: string };
export type CommuteState = Record<Trip, TripState>;
export type CommutePlace = { id: string; boundarySetId: string };

const boundaryCache = new Map<string, Promise<Boundaries>>();
function boundariesFor(setId: string) {
  let pending = boundaryCache.get(setId);
  if (!pending) {
    pending = loadBoundaries(setId);
    pending.catch(() => boundaryCache.delete(setId));
    boundaryCache.set(setId, pending);
  }
  return pending;
}

/** A central point inside each neighbourhood, used as the start of every trip. */
export async function neighbourhoodOrigins(places: CommutePlace[]): Promise<Origin[]> {
  const sets = await Promise.all([...new Set(places.map(p => p.boundarySetId))].map(async id => [id, await boundariesFor(id)] as const));
  const byId = new Map(sets.flatMap(([, b]) => b.features.map(f => [f.properties.geography_id, f] as const)));
  return places.flatMap(p => { const f = byId.get(p.id); return f ? [{ id: p.id, coordinates: representativePoint(f.geometry) }] : []; });
}

const pointKey = (p: GeoPoint | null | undefined) => p ? `${p.lng.toFixed(5)},${p.lat.toFixed(5)}` : "";

/** Travel times already found in this tab, per mode and destination, so a place is routed once.
 * The recommendations page fills it while ranking; the details panel then reads it when a recommended
 * card is hovered or opened, instead of waiting on a new routing request each time.
 * Failed requests are not cached, so they are retried. Kept in memory only, never stored. */
type CachedTimes = { meta: Omit<CommuteResult, "byId">; byId: Map<string, Commute> };
const timesCache = new Map<string, CachedTimes>();
const timesKey = (mode: TravelMode, destination: GeoPoint) => `${mode}:${pointKey(destination)}`;

function fromCache(key: string, ids: string[], all: boolean): CommuteResult | null {
  const hit = timesCache.get(key);
  if (!hit || (all && !ids.every(id => hit.byId.has(id)))) return null;
  return { ...hit.meta, byId: Object.fromEntries(ids.flatMap(id => { const c = hit.byId.get(id); return c ? [[id, c] as const] : []; })) };
}

/** Times for every one of these places if all were already found in this tab, otherwise null. */
export function cachedCommuteTimes(mode: TravelMode, destination: GeoPoint, ids: string[]): CommuteResult | null {
  return ids.length ? fromCache(timesKey(mode, destination), ids, true) : null;
}

/** Like `commuteTimes`, but only routes the places not already timed for this mode and destination. */
export async function commuteTimesCached(mode: TravelMode, origins: Origin[], destination: GeoPoint, signal?: AbortSignal): Promise<CommuteResult> {
  const key = timesKey(mode, destination);
  const missing = origins.filter(o => !timesCache.get(key)?.byId.has(o.id));
  if (missing.length) {
    const { byId, ...meta } = await commuteTimes(mode, missing, [destination.lng, destination.lat], signal);
    const entry = timesCache.get(key) ?? { meta, byId: new Map<string, Commute>() };
    entry.meta = meta;
    for (const [id, commute] of Object.entries(byId)) entry.byId.set(id, commute);
    timesCache.set(key, entry);
  }
  // No origins (e.g. no boundary matched) means nothing was routed or cached: an empty result, never null.
  return fromCache(key, origins.map(o => o.id), false) ?? { mode, method: "", source: null, byId: {} };
}

export function useCommutes(places: CommutePlace[], preferences: SearchProfile | null): CommuteState {
  const mode = preferences && isTravelMode(preferences.mode) ? preferences.mode : "Transit";
  const destinations: Record<Trip, GeoPoint | null> = { work: preferences?.workPoint ?? null, school: preferences?.schoolPoint ?? null };
  const key = `${places.map(p => `${p.boundarySetId}/${p.id}`).join("|")}:${mode}:${pointKey(destinations.work)}:${pointKey(destinations.school)}`;
  const [state, setState] = useState<{ key: string; value: CommuteState } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    const trips = (["work", "school"] as const).filter(t => destinations[t]);
    if (!places.length || !trips.length) return;
    const update = (trip: Trip, value: TripState) => setState(s => {
      const base: CommuteState = s?.key === key ? s.value : { work: { status: "no-destination" }, school: { status: "no-destination" } };
      return { key, value: { ...base, [trip]: value } };
    });
    // Already timed in this tab (e.g. by the recommendations page): `pick` shows those without waiting.
    const pending = trips.filter(t => !cachedCommuteTimes(mode, destinations[t]!, places.map(p => p.id)));
    if (!pending.length) return;
    neighbourhoodOrigins(places).then(origins => Promise.all(pending.map(trip => {
      return commuteTimesCached(mode, origins, destinations[trip]!, abort.signal)
        .then(result => { if (!abort.signal.aborted) update(trip, { status: "ready", result }); })
        .catch((e: Error) => { if (!abort.signal.aborted) update(trip, { status: "error", message: e.message || "Travel times are unavailable." }); });
    }))).catch((e: Error) => {
      if (!abort.signal.aborted) for (const trip of pending) update(trip, { status: "error", message: e.message || "Could not load neighbourhood boundaries." });
    });
    return () => abort.abort();
    // `key` captures every input that changes the result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state?.key === key ? state.value : null;
  const pick = (trip: Trip): TripState => {
    if (!destinations[trip] || !places.length) return { status: "no-destination" };
    const value = current?.[trip];
    if (value && value.status !== "no-destination") return value;
    const cached = cachedCommuteTimes(mode, destinations[trip]!, places.map(p => p.id));
    return cached ? { status: "ready", result: cached } : { status: "loading" };
  };
  return { work: pick("work"), school: pick("school") };
}

/** Minutes for one place, or null when unavailable. */
export function tripMinutes(state: TripState, id: string): number | null {
  return state.status === "ready" ? state.result.byId[id]?.minutes ?? null : null;
}
