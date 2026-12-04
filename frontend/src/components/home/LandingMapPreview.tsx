"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { loadWorkspaceData } from "../explorer/data";
import type { BoundarySet } from "../explorer/types";
import MapView from "../map/MapView";
import { loadBoundaries, type Boundaries } from "@/lib/boundaries";
import { aerialDatasetForTimelineYear } from "@/lib/historicalImagery";
import { MAPBOX_TOKEN } from "@/lib/mapbox";
import styles from "./home.module.css";

// Highlighted in the preview. Looked up by name within one boundary set at a
// time; it does not claim the area is the same across boundary sets.
const FEATURED_NAME = "Annex";

function canShowMap() {
  return !!MAPBOX_TOKEN && !!document.createElement("canvas").getContext("webgl2");
}

/** The landing timeline switches Census boundaries and aerial imagery together. */
export default function LandingMapPreview() {
  const [showMap] = useState(canShowMap);
  const [sets, setSets] = useState<BoundarySet[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<{ setId: string; data: Boundaries } | null>(null);
  const requests = useRef(new Map<string, Promise<Boundaries>>());
  const years = [...new Set(sets.flatMap((s) => s.years))].sort((a, b) => a - b);
  const activeYear = year ?? years.at(-1);
  const aerial = activeYear === undefined ? undefined : aerialDatasetForTimelineYear(activeYear);
  const activeSet = sets.find((s) => activeYear !== undefined && s.years.includes(activeYear));
  const featured = activeSet?.neighbourhoods.find((n) => n.name === FEATURED_NAME) ?? activeSet?.neighbourhoods[0];
  const activeSetId = activeSet?.id;
  const boundaries = loaded && loaded.setId === activeSetId ? loaded.data : null;

  useEffect(() => {
    const abort = new AbortController();
    // Without Census data the map still shows Toronto; the timeline is left out.
    loadWorkspaceData(abort.signal).then((data) => setSets(data.boundary_sets)).catch(() => {});
    return () => abort.abort();
  }, []);

  useEffect(() => {
    if (!activeSetId) return;
    let current = true;
    let request = requests.current.get(activeSetId);
    if (!request) {
      request = loadBoundaries(activeSetId);
      requests.current.set(activeSetId, request);
    }
    request
      .then((data) => { if (current) setLoaded({ setId: activeSetId, data }); })
      .catch(() => { requests.current.delete(activeSetId); });
    return () => { current = false; };
  }, [activeSetId]);

  const openLabel = featured ? `Open ${featured.name} on the historical map` : "Open the historical map";
  const params = new URLSearchParams();
  if (featured) params.set("neighbourhood", featured.id);
  if (activeYear !== undefined) params.set("year", String(activeYear));
  const href = params.size ? `/housing/?${params}` : "/housing/";

  return <div className={styles.previewCard}>
    <div className={styles.previewHeader}><div>{featured ? `${featured.name}, Toronto` : "Toronto"}</div><span className={styles.previewBadge}>Live map preview</span></div>
    <div className={styles.previewStage}>
      {showMap ? <>
        <MapView preview historicalDataset={aerial} selected={null} boundaries={boundaries} selectedGeographyId={featured?.id} className={styles.previewMap} />
        <Link href={href} className={styles.previewLink} aria-label={openLabel} />
        <p className={styles.mapCaption} aria-live="polite">{aerial ? `${aerial.year} aerial imagery${aerial.year === activeYear ? "" : ` (closest to ${activeYear})`}` : "Present-day basemap"}</p>
      </> : <p className={styles.previewFallback}>The map preview can&apos;t load here. <Link href={href}>Open the explorer</Link> to browse Toronto&apos;s neighbourhoods.</p>}
      {activeYear !== undefined && <div className={styles.previewTimeline}>
        <div><p className={styles.kicker}>MOVE THROUGH TIME</p><span>{activeYear}</span></div>
        <div className={styles.previewYears} role="group" aria-label="Choose a Census year">{years.map(y => <button type="button" key={y} aria-pressed={y === activeYear} onClick={() => setYear(y)}><span />{y}</button>)}</div>
      </div>}
    </div>
    <p className={styles.previewFootnote}>Open the historical map to explore imagery and Census layers.</p>
  </div>;
}
