"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { comparisonHref, explorerHref, parsePlaces, readSavedRaw, subscribeSaved, writeSaved } from "../workflow/state";
import { useTeacher } from "../workflow/Teacher";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AcrossTimePanel } from "./AcrossTimePanel";
import { PlacesSidebar, type ExplorerPlace, type SidebarMode } from "./PlacesSidebar";
import { groupHistoricalPhotos, type HistoricalPhoto, type PhotoViewport } from "@/lib/historicalPhotos";
import { HISTORY_YEARS, LAST_HISTORY_YEAR } from "@/lib/historicalDates";
import { CensusTimeline } from "./CensusTimeline";
import { NeighbourhoodDetailsPanel } from "./NeighbourhoodDetailsPanel";
import type { BoundarySet, ExplorationSelection, NeighbourhoodProfile } from "./types";
import styles from "./explorer.module.css";
import { loadWorkspaceData, loadProfile, type Catalog } from "./data";
import { MAPBOX_TOKEN, TORONTO_BBOX } from "@/lib/mapbox";
import { findAtSameLocation, loadBoundaries } from "@/lib/boundaries";

const NO_RECOMMENDATIONS: ExplorerPlace[] = [];
const defaultNeighbourhoodId = (set: BoundarySet) => set.neighbourhoods.find(n => n.code === '1')?.id ?? set.neighbourhoods[0].id;
function boundarySetForYear(sets: BoundarySet[], year: number) {
  const preferred = year >= 2021 ? "toronto-158" : "toronto-140";
  return sets.find(set => set.id === preferred && set.years.includes(year))
    ?? sets.find(set => set.years.includes(year))
    ?? sets.find(set => set.id === preferred)
    ?? sets[0];
}

async function matchBoundarySet(selection: ExplorationSelection, target: BoundarySet, signal: AbortSignal) {
  if (selection.boundarySetId === target.id) return selection;
  try {
    const [source, destination] = await Promise.all([
      loadBoundaries(selection.boundarySetId, signal), loadBoundaries(target.id, signal),
    ]);
    const id = findAtSameLocation(source, selection.geographyId, destination)?.properties.geography_id;
    if (id && target.neighbourhoods.some(place => place.id === id)) {
      return { ...selection, boundarySetId: target.id, geographyId: id };
    }
  } catch {
    // Keep the selected location if its corresponding boundary cannot be resolved.
  }
  return selection;
}

type SavedPlace = ExplorerPlace;
/** Shared selection is owned here. A teammate can mount the map with renderMap
 * and route map clicks through onSelectionChange; the panel and timeline sync. */
export function ExplorationWorkspace({ renderMap, recommendedPlaces = NO_RECOMMENDATIONS, initialSidebar = "collapsed", initialAcrossTime = false, recommendationNotice = "" }: {
  initialSidebar?: SidebarMode; initialAcrossTime?: boolean; recommendationNotice?: string;
  recommendedPlaces?: ExplorerPlace[];
  renderMap?: (selection: ExplorationSelection | null, onSelectionChange: (selection: ExplorationSelection) => void, history: {
    year: number;
    hasCensus: boolean;
    photoGroups: ReturnType<typeof groupHistoricalPhotos> | undefined;
    onPhotoViewport?: (bounds: PhotoViewport) => void;
  }) => ReactNode;
}) {
  const [yearWithoutSelection, setYearWithoutSelection] = useState(LAST_HISTORY_YEAR);
  const [photoBounds, setPhotoBounds] = useState(TORONTO_BBOX.join(","));
  const onPhotoViewport = useCallback((bounds: PhotoViewport) => setPhotoBounds(bounds.join(",")), []);
  const [photoResponse, setPhotoResponse] = useState<{ year: number; photos: HistoricalPhoto[] | null }>();
  const [photoRetry, setPhotoRetry] = useState(0);
  const router = useRouter();
  const { openTeacher, setContext } = useTeacher();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [sets, setSets] = useState<BoundarySet[]>([]);
  const [selection, setSelection] = useState<ExplorationSelection | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sidebar, setSidebar] = useState<SidebarMode>(initialSidebar);
  const [acrossTime, setAcrossTime] = useState(initialAcrossTime);
  const [preview, setPreview] = useState<ExplorationSelection | null>(null);
  const viewSelection = preview ?? selection;
  const [result, setResult] = useState<{ key: string; profile: NeighbourhoodProfile } | null>(null);
  const [profileError, setProfileError] = useState<{ key: string; message: string } | null>(null);
  const storedSaved = useSyncExternalStore(subscribeSaved, readSavedRaw, () => '[]');
  const saved = useMemo(() => parsePlaces(storedSaved), [storedSaved]);
  const [storageNotice, setStorageNotice] = useState('');
  const switchAbort = useRef<AbortController | null>(null);
  const selectionKey = viewSelection ? `${viewSelection.geographyId}:${viewSelection.year}` : '';
  const activeSet = sets.find(s => s.id === viewSelection?.boundarySetId);
  const selectedPlace = activeSet?.neighbourhoods.find(n => n.id === viewSelection?.geographyId);
  const profile = result?.key === selectionKey ? result.profile : null;
  const error = profileError?.key === selectionKey ? profileError.message : '';

  const year = viewSelection?.year ?? yearWithoutSelection;
  const censusYears = useMemo(() => [...new Set(sets.flatMap(set => set.years))], [sets]);
  const hasCensus = activeSet?.years.includes(year) ?? false;
  const photoFrom = `${year}-01-01`;
  const photoTo = `${year}-12-31`;
  const photoKey = renderMap && MAPBOX_TOKEN
    ? new URLSearchParams({ from: photoFrom, to: photoTo, bbox: photoBounds }).toString()
    : "";
  // Keep pins visible during viewport refreshes. A date change still clears stale results.
  const currentPhotos = photoKey && photoResponse?.year === year ? photoResponse : undefined;
  const photoGroups = useMemo(() => currentPhotos?.photos ? groupHistoricalPhotos(currentPhotos.photos) : undefined, [currentPhotos]);

  useEffect(() => {
    if (!photoKey) return;
    const abort = new AbortController();
    fetch(`/api/historical-photos/?${photoKey}`, { signal: abort.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Photo catalog unavailable");
        return await response.json() as { photos: HistoricalPhoto[] };
      })
      .then(({ photos }) => {
        if (!abort.signal.aborted) setPhotoResponse({ year, photos });
      })
      .catch(() => {
        if (!abort.signal.aborted) setPhotoResponse({ year, photos: null });
      });
    return () => abort.abort();
  }, [photoKey, year, photoRetry]);

  const photoCount = photoGroups?.reduce((count, group) => count + group.length, 0) ?? 0;
  useEffect(() => {
    const abort = new AbortController();
    loadWorkspaceData(abort.signal).then(async data => {
      setCatalog(data.catalog);
      setSets(data.boundary_sets);
      const params = new URLSearchParams(window.location.search);
      const requestedId = params.get('neighbourhood') ?? (initialSidebar === 'recommended' ? recommendedPlaces[0]?.id : initialSidebar === 'saved' ? parsePlaces(readSavedRaw())[0]?.id : null);
      if (params.get('list') === 'recommended' && initialSidebar !== 'recommended') { router.replace('/housing/recommended/'); return; }
      if (params.get('list') === 'saved') setSidebar('saved');
      if (params.get('view') === 'across-time') setAcrossTime(true);
      const requestedSet = data.boundary_sets.find(s => s.neighbourhoods.some(n => n.id === requestedId));
      const current = requestedSet ?? data.boundary_sets.find(s => s.id === 'toronto-158') ?? data.boundary_sets[0];
      if (!current || !current.years.length || !current.neighbourhoods.length) {
        setLoadError('No neighbourhood data is loaded. Import the published Census data to explore housing.');
        return;
      }
      const requestedYear = Number(params.get("year"));
      const year = HISTORY_YEARS.includes(requestedYear) ? requestedYear : Math.max(...data.boundary_sets.flatMap(set => set.years));
      const target = boundarySetForYear(data.boundary_sets, year);
      const next = requestedSet && requestedId
        ? await matchBoundarySet({ boundarySetId: requestedSet.id, geographyId: requestedId, year }, target, abort.signal)
        : { boundarySetId: target.id, geographyId: defaultNeighbourhoodId(target), year };
      if (!abort.signal.aborted) setSelection(next);
    }).catch(e => { if (!abort.signal.aborted) setLoadError(e.message); });
    return () => abort.abort();
  }, [initialSidebar, recommendedPlaces, router]);

  useEffect(() => {
    if (!viewSelection || !catalog || !hasCensus) return;
    const abort = new AbortController();
    const key = `${viewSelection.geographyId}:${viewSelection.year}`;
    loadProfile(catalog, viewSelection.geographyId, viewSelection.year, abort.signal)
      // A request for an earlier choice can still finish after it was cancelled; drop it.
      .then(data => { if (abort.signal.aborted) return; setResult({ key, profile: data }); setProfileError(null); })
      .catch(e => { if (!abort.signal.aborted) setProfileError({ key, message: e.message }); });
    return () => abort.abort();
  }, [viewSelection, catalog, hasCensus]);

  function savePlaces(next: SavedPlace[]) {
    if (!writeSaved(next)) setStorageNotice('Saved places are available for this session only.');
  }
  function updateSelection(next: ExplorationSelection) {
    setPreview(null);
    const set = sets.find(s => s.id === next.boundarySetId);
    if (set && (next.year === year || set.years.includes(next.year)) && set.neighbourhoods.some(n => n.id === next.geographyId)) setSelection(next);
  }
  async function changeYear(year: number) {
    switchAbort.current?.abort();
    setPreview(null);
    if (!viewSelection) {
      setYearWithoutSelection(year);
      return;
    }
    const next = { ...viewSelection, year };
    setSelection(next);
    const target = boundarySetForYear(sets, year);
    if (!target || target.id === next.boundarySetId) return;
    const abort = switchAbort.current = new AbortController();
    const matched = await matchBoundarySet(next, target, abort.signal);
    if (!abort.signal.aborted) setSelection(current => current === next ? matched : current);
  }
  useEffect(() => {
    setContext(profile ? { profiles: [profile], title: `${profile.geography.name} · ${profile.year} Census` } : null);
    return () => setContext(null);
  }, [profile, setContext]);
  const isSaved = !!profile && saved.some(s => s.id === profile.geography.id);
  function addSelected() {
    if (profile && !isSaved && saved.length < 5) {
      savePlaces([...saved, { id: profile.geography.id, name: profile.geography.name, year: profile.year, boundary: profile.geography.boundary_set }]);
      setSidebar("saved");
    }
  }
  function placeSelection(place: ExplorerPlace): ExplorationSelection | null {
    const set = sets.find(s => s.id === place.boundary && s.years.includes(place.year) && s.neighbourhoods.some(n => n.id === place.id));
    return set ? { boundarySetId: set.id, geographyId: place.id, year: place.year } : null;
  }
  function openComparison(places: ExplorerPlace[]) {
    router.push(comparisonHref(places, sidebar === "recommended" ? "recommended" : "saved"));
  }
  return <div className={styles.explorer}>
    <header className={styles.navigation}>
      <Link href="/" className={styles.brand}>NEIGHBOURHOOD / EXPLORER</Link>
      <span className={styles.navContext}>Toronto · Neighbourhoods</span>
      <nav className={styles.viewNavigation} aria-label="Exploration views"><Link href="/housing/" aria-current="page">3D Map explorer</Link><button type="button" onClick={() => openComparison(saved)}>Compare selection</button><span>BROWSE THROUGH TIME</span></nav>
      {/* eslint-disable-next-line @next/next/no-img-element -- local Figma icon */}
      <Link href="/housing/profile/" className={styles.profileLink} aria-label="Open your profile"><img src="/icons/explorer/profile.svg" width={24} height={24} alt="" /></Link>
    </header>
    <main className={`${styles.workspace} ${sidebar !== "collapsed" ? styles.workspaceExpanded : ""}`}>
      <PlacesSidebar mode={sidebar} onModeChange={mode => { if (mode === "recommended") router.push("/housing/recommended/"); else if (mode === "saved" && initialSidebar === "recommended") router.push("/housing/saved/"); else { setSidebar(mode); setPreview(null); } }} saved={saved} recommended={recommendedPlaces} selectedId={viewSelection?.geographyId}
        onSelect={place => { const next = placeSelection(place); if (next) updateSelection(next); }}
        onPreview={place => setPreview(place ? placeSelection(place) : null)} onRemove={place => savePlaces(saved.filter(p => p.id !== place.id || p.year !== place.year))}
        onCompare={openComparison} notice={sidebar === "recommended" ? recommendationNotice : storageNotice} />
      <section className={styles.mapArea} aria-label="Shared exploration map area">
        {!renderMap && <div className={styles.mapTopline}><span className={styles.kicker}>EXPLORE A NEIGHBOURHOOD</span><span className={styles.mapStatus}>Map integration pending</span></div>}
        {/* The map's search replaces this picker, but neither is available without a Mapbox token. */}
        {(!renderMap || !MAPBOX_TOKEN) && selection && activeSet && <div className={styles.locationControls}>
          <label>Neighbourhood<select aria-label="Neighbourhood" value={selection.geographyId} onChange={e => setSelection({ ...selection, geographyId: e.target.value })}>{activeSet.neighbourhoods.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
        </div>}
        {renderMap ? <div className={styles.mapSlot}>{renderMap(viewSelection, updateSelection, { year, hasCensus, photoGroups, onPhotoViewport })}</div> : loadError ? <div className={styles.mapMessage} role="alert"><h1>Data is unavailable</h1><p>{loadError}</p><button className={styles.secondaryButton} onClick={() => window.location.reload()}>Try again</button></div> : !selection ? <div className={styles.mapMessage} role="status">Loading neighbourhoods…</div> : <div className={styles.mapMessage}>
          <span className={styles.mapPlaceholderMark} aria-hidden="true">⌖</span><span className={styles.kicker}>A SPACE FOR EXPLORATION</span><h2>The map belongs here.</h2><p>Explore housing in the details panel.<br />The shared map will connect here when it is ready.</p><span className={styles.placeholderTag}>Housing data connected <span aria-hidden="true">✓</span></span>
        </div>}
        <div className={styles.mapDock}>
          {selection && activeSet && <div className={styles.dockRow}>
            <div className={styles.selectedCard}><span className={styles.rustKicker}>SELECTED PLACE</span><strong>{selectedPlace?.name}</strong></div>
            <button type="button" className={styles.acrossTime} disabled={!hasCensus && !acrossTime} onClick={() => router.push(explorerHref(viewSelection, !acrossTime))}>{acrossTime ? "Back to single-period view" : "Compare this location across time"}</button>
          </div>}
          <CensusTimeline censusYears={censusYears} year={year} onYearChange={changeYear} photoStatus={photoKey && (!currentPhotos ? "Loading historical photos…" : currentPhotos.photos === null ?
            <>Historical photos unavailable. <button type="button" onClick={() => {
              setPhotoResponse(undefined);
              setPhotoRetry(count => count + 1);
            }}>Retry</button></> : photoGroups?.length
              ? `${photoCount} ${photoCount === 1 ? "photo" : "photos"} at ${photoGroups.length} ${photoGroups.length === 1 ? "location" : "locations"}. Hover or tap a brown pin.`
              : `No historical photos in this view for ${year}.`)} />
        </div>
      </section>
      {profile ? acrossTime ? <AcrossTimePanel key={profile.geography.id} profile={profile} onCompare={addSelected} onAskTeacher={openTeacher} saved={isSaved} limitReached={saved.length >= 5} /> : <NeighbourhoodDetailsPanel profile={profile} catalog={catalog} saved={isSaved} limitReached={saved.length >= 5} onCompare={addSelected} onAskTeacher={openTeacher} /> : <aside className={styles.detailsPanel}><div className={styles.panelScroll} role={error ? 'alert' : 'status'}><span className={styles.kicker}>NEIGHBOURHOOD DETAILS</span><h2>{error ? 'Could not load this selection' : loadError ? 'Waiting for published data' : viewSelection && !hasCensus ? `No Census housing data for ${year}` : 'Loading housing data…'}</h2><p>{error || loadError || (viewSelection && !hasCensus ? 'Choose a marked Census year to view neighbourhood data.' : 'Finding the selected Census period and its sources.')}</p>{error && <button className={styles.secondaryButton} onClick={() => setSelection(s => s ? { ...s } : null)}>Try again</button>}</div></aside>}
    </main>

  </div>;
}
