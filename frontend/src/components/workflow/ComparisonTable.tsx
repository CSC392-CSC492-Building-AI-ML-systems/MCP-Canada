"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { measuredNumber, money } from "../explorer/NeighbourhoodDetailsPanel";
import type { NeighbourhoodProfile } from "../explorer/types";
import { DESTINATION_LABELS, destinationSummary, type SearchProfile } from "./state";
import { type AmenityKey, type ComparisonExtras, type NearbyCategory } from "./comparison-extras";
import { FACTORS, lifestyleMatch, scoreBreakdown, screenScore, type Breakdown } from "./scoring";
import { useTeacherScores } from "./Teacher";
import { tripMinutes, type CommuteState } from "./commutes";
import { TripValue, tripNote } from "./TripCells";
import styles from "./workflow.module.css";

const ComparisonMap = dynamic(() => import("../map/ComparisonMap"), {
  ssr: false, loading: () => <div style={{ height: 180 }} role="status">Loading map…</div>,
});

const nearbyRows: [AmenityKey, string, string, NearbyCategory][] = [
  ["libraries", "Libraries within 1 km", "Current branch list", "library"],
  ["schools", "Schools within 1 km", "City school list, all types", "school"],
  ["childcare", "Licensed child care centres within 1 km", "City of Toronto Children's Services", "childcare"],
  ["groceries", "Supermarkets & grocers within 1 km", "OpenStreetMap; convenience stores excluded", "grocery"],
  ["errands", "Pharmacies, banks & post offices within 1 km", "OpenStreetMap", "errand_service"],
  ["transitStops", "Transit stops within 1 km", "TTC schedule feed; each platform or direction counts", "transit_stop"],
  ["dining", "Restaurants, cafés & bars within 1 km", "OpenStreetMap; includes pubs and nightclubs, fast food excluded", "dining"],
  ["culturalSpaces", "Cultural spaces within 1 km", "City of Toronto 2019 inventory (not refreshed since): performance, arts, heritage, multipurpose", "cultural_space"],
];
/** Gap labels for the "Data gaps" row. */
const gapName: Record<NearbyCategory, string> = { library: "libraries", school: "schools", grocery: "groceries", transit_stop: "transit stops",
  dining: "dining", errand_service: "everyday services", childcare: "child care", cultural_space: "cultural spaces" };

const noTrips: CommuteState = { work: { status: "no-destination" }, school: { status: "no-destination" } };

/** Same breakdown as the neighbourhood panel and recommendations, so a place scores the same everywhere
 * (the comparison table and its score chart both use this). Null for a place until its extras load. */
export function comparisonBreakdowns(profiles: NeighbourhoodProfile[], preferences: SearchProfile | null, extras: ComparisonExtras | null, commutes: CommuteState = noTrips): (Breakdown | null)[] {
  return profiles.map(p => extras ? scoreBreakdown(measuredNumber(p.metrics.cost), extras.byPlace[p.geography.id], preferences,
    { work: tripMinutes(commutes.work, p.geography.id), school: tripMinutes(commutes.school, p.geography.id) }) : null);
}

export function ComparisonTable({ profiles, preferences, extras, commutes = noTrips }: { profiles: NeighbourhoodProfile[]; preferences: SearchProfile | null; extras: ComparisonExtras | null; commutes?: CommuteState }) {
  const costs = profiles.map(p => measuredNumber(p.metrics.cost));
  const cheapest = Math.min(...costs.filter((n): n is number => n !== null));
  const show = (p: NeighbourhoodProfile, key: "cost" | "income" | "burden") => {
    const m = p.metrics[key]; const n = measuredNumber(m);
    return n === null ? "—" : m.unit?.startsWith("CAD") ? money(n) : m.unit === "percent" ? `${n.toFixed(1)}%` : n.toLocaleString("en-CA");
  };
  const num = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("en-CA");
  const pct = (n: number | null | undefined) => n == null ? "—" : `${n.toFixed(1)}%`;
  const breakdowns = comparisonBreakdowns(profiles, preferences, extras, commutes);
  const scores = breakdowns.map(b => b?.score ?? null);
  const best = Math.max(...scores.filter((n): n is number => n !== null));
  useTeacherScores(preferences ? profiles.flatMap((p, i) => { const b = breakdowns[i]; return b ? [screenScore(p.geography.name, b)] : []; }) : null);
  return <div className={styles.tableScroll}><table className={styles.compareTable} style={{ minWidth: 220 + profiles.length * 272 }}><caption className={styles.srOnly}>Neighbourhoods compared for one shared Census year and boundary set</caption><thead><tr><th scope="col">{profiles[0]?.year} snapshot</th>{profiles.map(p => <th key={p.geography.id} scope="col">
    <ComparisonMap geographyId={p.geography.id} boundarySetId={p.geography.boundary_set} name={p.geography.name} /><Link href={`/housing/?neighbourhood=${encodeURIComponent(p.data_geography?.id ?? p.geography.id)}&year=${p.year}`}>{p.geography.name}</Link><small>Toronto · {p.year} Census<br />Live map · present-day basemap</small></th>)}</tr></thead><tbody>
    <tr><th scope="row">Match score<small>Weighted by your profile · factors without data are left out, never counted as zero</small></th>{profiles.map((p, i) => { const b = breakdowns[i];
      const missing = b?.factors.filter(f => f.status === "unavailable").map(f => f.label.toLowerCase()) ?? [];
      return <td key={p.geography.id} className={scores[i] !== null && scores[i] === best && profiles.length > 1 ? styles.best : undefined}>{!extras ? "…" : !preferences ? <>—<small>Complete your profile to see a match score</small></> : b?.score == null ? <>—<small>No weighted factor has data here</small></>
        : <>{b.score} / 100<small>Based on {b.coverage.used} of {b.coverage.weighted} factors{missing.length ? ` · no data: ${missing.join(", ")}` : ""}</small></>}</td>; })}</tr>
    {preferences && FACTORS.map((factor, f) => <tr key={factor.key}><th scope="row">{factor.label}<small>Out of 100{preferences.weights[f] ? ` · your weight ${preferences.weights[f]}` : ""}</small></th>{profiles.map((p, i) => { const row = breakdowns[i]?.factors[f];
      return <td key={p.geography.id}>{!extras || !row ? "…" : row.status === "scored" ? <>{row.score} / 100<small>{row.detail}</small></> : row.status === "off" ? <>Off<small>Weight 0 in your profile</small></> : <>n/a<small>{row.reason}</small></>}</td>; })}</tr>)}
    <tr><th scope="row">Renter shelter / month</th>{profiles.map((p, i) => <td key={p.geography.id} className={costs[i] !== null && costs[i] === cheapest ? styles.best : undefined}>{show(p, "cost")}</td>)}</tr>
    <tr><th scope="row">Published household income / year</th>{profiles.map(p => <td key={p.geography.id}>{show(p, "income")}</td>)}</tr>
    <tr><th scope="row">Share of your income<small>Rent ÷ (yearly income in your profile ÷ 12)</small></th>{profiles.map((p, i) => <td key={p.geography.id}>{costs[i] === null ? "—" : !preferences || !(Number(preferences.income) > 0) ? <>Not provided<small>Add your yearly income in your profile</small></> : `${(costs[i]! / (Number(preferences.income) / 12) * 100).toFixed(1)}%`}</td>)}</tr>
    <tr><th scope="row">Within your rent budget</th>{profiles.map((p, i) => <td key={p.geography.id}>{costs[i] === null ? "—" : !preferences || !(Number(preferences.rent) > 0) ? <>Not provided<small>Add a max monthly rent in your profile</small></> : costs[i]! <= Number(preferences.rent) ? "Yes" : "No"}</td>)}</tr>
    <tr><th scope="row">Published housing burden{profiles.find(p => p.metrics.burden.unit)?.metrics.burden.unit === "households" ? " (households)" : " (%)"}</th>{profiles.map(p => <td key={p.geography.id}>{show(p, "burden")}</td>)}</tr>
    <tr><th scope="row">Population</th>{profiles.map(p => <td key={p.geography.id}>{num(extras?.byPlace[p.geography.id]?.population)}</td>)}</tr>
    <tr><th scope="row">Children (0–14)</th>{profiles.map(p => <td key={p.geography.id}>{pct(extras?.byPlace[p.geography.id]?.childrenPct)}</td>)}</tr>
    <tr><th scope="row">Seniors (65+)</th>{profiles.map(p => <td key={p.geography.id}>{pct(extras?.byPlace[p.geography.id]?.seniorsPct)}</td>)}</tr>
    <tr><th scope="row">Houses & low-rise homes<small>Share of occupied dwellings: detached, semi, row, duplex · Census 2021 only</small></th>{profiles.map(p => <td key={p.geography.id}>{pct(extras?.byPlace[p.geography.id]?.lowRisePct)}</td>)}</tr>
    <tr><th scope="row">Immigrants<small>Share of residents · Census 2021 only · for context, not scored</small></th>{profiles.map(p => <td key={p.geography.id}>{pct(extras?.byPlace[p.geography.id]?.immigrantPct)}</td>)}</tr>
    <tr><th scope="row">Visible minority residents<small>Share of residents · Census 2021 only · for context, not scored</small></th>{profiles.map(p => <td key={p.geography.id}>{pct(extras?.byPlace[p.geography.id]?.visibleMinorityPct)}</td>)}</tr>
    {(["work", "school"] as const).map(trip => <tr key={trip}><th scope="row">To {DESTINATION_LABELS[trip].toLowerCase()}{preferences && ` · ${preferences.mode}`}<small>{destinationSummary(preferences, trip)}</small><small>{tripNote(trip, commutes[trip])}</small></th>{profiles.map(p => <td key={p.geography.id}><TripValue state={commutes[trip]} id={p.geography.id} limit={preferences?.trip} /></td>)}</tr>)}
    {nearbyRows.map(([key, label, note, category]) => <tr key={key}><th scope="row">{label}<small>{note}{extras?.asOf[category] ? ` · ${extras.asOf[category]}` : ""}, not historical</small></th>{profiles.map(p => { const place = extras?.byPlace[p.geography.id]; const r = place?.ranks?.[key];
      return <td key={p.geography.id}>{extras ? <>{num(place?.[key])}{r != null && <small>Denser than about {r}% of {p.geography.boundary_set === "toronto-140" ? "the 140" : "the 158"} neighbourhoods</small>}</> : "…"}</td>; })}</tr>)}
    <tr><th scope="row">Parks within 1 km<small>City Green Spaces{extras?.asOf.park ? ` · ${extras.asOf.park}` : ""}, current, not historical · green space as share of area</small></th>{profiles.map(p => { const place = extras?.byPlace[p.geography.id];
      return <td key={p.geography.id}>{!extras ? "…" : place?.parks == null ? "—" : <>{num(place.parks)}{place.greenSharePct != null && <small>{place.greenSharePct.toFixed(1)}% of the area is green space</small>}</>}</td>; })}</tr>
    <tr><th scope="row">Safety: reported major crime<small>Per 100,000 residents · Toronto Police; assault, auto theft, break and enter, robbery, theft over $5,000</small></th>{profiles.map(p => { const place = extras?.byPlace[p.geography.id]; const s = place?.safety;
      return <td key={p.geography.id}>{s ? <>{Math.round(s.rate).toLocaleString("en-CA")}<small>Lower than {s.saferThanPct}% of Toronto neighbourhoods · {s.year} · median {Math.round(s.cityMedian).toLocaleString("en-CA")}</small></> : extras ? <>—{place?.safetyGap && <small>{place.safetyGap}</small>}</> : "…"}</td>; })}</tr>
    <tr><th scope="row">Lifestyle match<small>Your chosen lifestyle priorities that have data</small></th>{profiles.map(p => { const m = extras ? lifestyleMatch(extras.byPlace[p.geography.id], preferences?.priorities) : null;
      return <td key={p.geography.id}>{!extras ? "…" : !m ? <>—<small>Choose lifestyle priorities in your profile</small></> : <>{m.score === null ? "—" : `${m.score} / 100`}<small>{[m.scored.length ? `Scored: ${m.scored.join(", ")}` : "", m.unscored.length ? `Not scored (no data): ${m.unscored.join(", ")}` : ""].filter(Boolean).join(" · ")}</small></>}</td>; })}</tr>
    <tr><th scope="row">Data gaps</th>{profiles.map(p => { const place = extras?.byPlace[p.geography.id];
      const tripGaps = (["work", "school"] as const).flatMap(trip => commutes[trip].status !== "no-destination" && commutes[trip].status !== "loading" && tripMinutes(commutes[trip], p.geography.id) === null ? [`${DESTINATION_LABELS[trip].toLowerCase()} time`] : []);
      const gaps = [...(commutes.work.status === "no-destination" && commutes.school.status === "no-destination" ? ["commute"] : tripGaps), ...(extras && place?.parks == null ? ["parks"] : []), ...(extras && lifestyleMatch(place, preferences?.priorities)?.score == null ? ["lifestyle"] : []), ...(extras && !place?.safety ? ["safety"] : []), ...nearbyRows.flatMap(([key, , , category]) => extras && place?.[key] == null ? [gapName[category]] : []), ...(measuredNumber(p.metrics.cost) === null ? ["shelter cost"] : [])];
      return <td key={p.geography.id}>{p.available_years.length === 0 ? `No ${p.year} Census data for this area (boundaries changed in 2021). ` : ""}{gaps.join(", ").replace(/^./, c => c.toUpperCase())}</td>; })}</tr>
  </tbody></table></div>;
}
