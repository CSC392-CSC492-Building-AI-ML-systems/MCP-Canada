"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { comparisonHref, explorerHref, parsePlaces, parseProfile, PROFILE_KEY, readSavedRaw, readSession, RECOMMENDED_KEY, subscribeSaved, subscribeSession, writeSaved, writeSession } from "../workflow/state";
import { loadRecommendations } from "../workflow/recommendation-data";
import { useTeacher } from "../workflow/Teacher";
import { WorkflowHeader } from "../workflow/WorkflowHeader";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AcrossTimePanel } from "./AcrossTimePanel";
import { PlacesSidebar, type ExplorerPlace, type SidebarMode } from "./PlacesSidebar";
import { groupHistoricalPhotos, type HistoricalPhoto, type PhotoViewport } from "@/lib/historicalPhotos";
import { HISTORY_YEARS, LAST_HISTORY_YEAR } from "@/lib/historicalDates";
import { CensusTimeline } from "./CensusTimeline";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { NeighbourhoodDetailsPanel } from "./NeighbourhoodDetailsPanel";
import type { BoundarySet, ExplorationSelection, NeighbourhoodProfile } from "./types";
import styles from "./explorer.module.css";
import { loadWorkspaceData, loadProfile, type Catalog } from "./data";
import { MAPBOX_TOKEN, TORONTO_BBOX } from "@/lib/mapbox";
import { findAtSameLocation, loadBoundaries } from "@/lib/boundaries";

const readProfileRaw = () => readSession(PROFILE_KEY);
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
export function ExplorationWorkspace({ renderMap, initialSidebar = "collapsed", initialAcrossTime = false }: {
  initialSidebar?: SidebarMode; initialAcrossTime?: boolean;
  renderMap?: (selection: ExplorationSelection | null, onSelectionChange: (selection: ExplorationSelection) => void, history: {
    year: number;
    hasCensus: boolean;
    photoGroups: ReturnType<typeof groupHistoricalPhotos> | undefined;
    onPhotoViewport?: (bounds: PhotoViewport) => void;
    placesOverlay: ReactNode;
    placesExpanded: boolean;
    collapsePlaces: () => void;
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
  const [recommendationsRequested, setRecommendationsRequested] = useState(initialSidebar === "recommended");
  const [recommendationRetry, setRecommendationRetry] = useState(0);
  const rawPreferences = useSyncExternalStore(subscribeSession, readProfileRaw, () => null);
  const preferences = useMemo(() => parseProfile(rawPreferences), [rawPreferences]);
  const [recommendationsResult, setRecommendationsResult] = useState<
    { preferences: typeof preferences; attempt: number; places: ExplorerPlace[]; notice: string; failed?: boolean }
  >();
  const initialRecommendationSelection = useRef<ExplorationSelection | null>(null);
  const [detailsCollapsed, setDetailsCollapsed] = useState(false);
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
  const hideDetails = !!viewSelection && !hasCensus;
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
      const requestedId = params.get('neighbourhood') ?? (initialSidebar === 'saved' ? parsePlaces(readSavedRaw())[0]?.id : null);
      const openRecommendations = initialSidebar === "recommended" || params.get("list") === "recommended";
      if (openRecommendations) {
        setSidebar("recommended");
        setRecommendationsRequested(true);
      }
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
      if (abort.signal.aborted) return;
      if (openRecommendations && !requestedId && !params.has("year")) initialRecommendationSelection.current = next;
      setSelection(next);
    }).catch(e => { if (!abort.signal.aborted) setLoadError(e.message); });
    return () => abort.abort();
  }, [initialSidebar]);

  useEffect(() => {
    if (!recommendationsRequested || !catalog || !preferences) return;
    const abort = new AbortController();
    loadRecommendations(catalog, preferences, abort.signal).then(data => {
      if (abort.signal.aborted) return;
      writeSession(RECOMMENDED_KEY, JSON.stringify(data.places));
      setRecommendationsResult({ ...data, preferences, attempt: recommendationRetry });
      const initial = initialRecommendationSelection.current;
      const first = data.places[0];
      initialRecommendationSelection.current = null;
      if (initial && first && sets.some(set => set.id === first.boundary && set.years.includes(first.year) && set.neighbourhoods.some(place => place.id === first.id))) {
        setSelection(current => current === initial ? { boundarySetId: first.boundary, geographyId: first.id, year: first.year } : current);
      }
    }).catch(error => {
      if (!abort.signal.aborted) setRecommendationsResult({
        preferences, attempt: recommendationRetry, places: [],
        notice: error instanceof Error ? error.message : "Recommendations could not be loaded.",
        failed: true,
      });
    });
    return () => abort.abort();
  }, [catalog, preferences, recommendationRetry, recommendationsRequested, sets]);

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
  const isSaved = saved.some(place => place.id === viewSelection?.geographyId);
  function addSelected() {
    if (viewSelection && selectedPlace && hasCensus && !isSaved && saved.length < 5) {
      savePlaces([...saved, { id: viewSelection.geographyId, name: selectedPlace.name, year, boundary: viewSelection.boundarySetId }]);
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
  const recommendations = recommendationsResult?.preferences === preferences && recommendationsResult.attempt === recommendationRetry
    ? recommendationsResult : undefined;
  const recommendationNotice = !preferences ? <><Link href="/housing/profile/">Complete your profile</Link> to find matching neighbourhoods.</>
    : loadError || (recommendations?.failed
      ? <>{recommendations.notice} <button type="button" onClick={() => setRecommendationRetry(attempt => attempt + 1)}>Try again</button></>
      : recommendations ? (recommendations.places.length ? null : recommendations.notice) : "Finding neighbourhoods…");
  function changePlacesMode(mode: SidebarMode) {
    setSidebar(mode);
    setPreview(null);
    if (mode === "recommended") setRecommendationsRequested(true);
  }
  const placesOverlay = (
    <PlacesSidebar mode={sidebar} onModeChange={changePlacesMode} saved={saved} recommended={recommendations?.places ?? []} selectedId={selection?.geographyId}
      onSelect={place => { const next = placeSelection(place); if (next) updateSelection(next); }}
      onPreview={place => {
        const next = place ? placeSelection(place) : null;
        const alreadySelected = next?.geographyId === selection?.geographyId && next?.year === selection?.year;
        setPreview(current => alreadySelected || !next ? null :
          current?.geographyId === next.geographyId && current.year === next.year ? current : next);
      }} onRemove={place => savePlaces(saved.filter(p => p.id !== place.id || p.year !== place.year))}
      onCompare={openComparison} notice={sidebar === "recommended" ? recommendationNotice : storageNotice}
      rankingNote={recommendations?.places.length ? recommendations.notice : undefined} />
  );
  return <div className={styles.explorer}>
    <WorkflowHeader />
    <main className={`${styles.workspace} ${detailsCollapsed ? styles.workspaceDetailsCollapsed : ""}`}>
      <section className={hideDetails ? `${styles.mapArea} ${styles.mapAreaExpanded}` : styles.mapArea} aria-label="Shared exploration map area">
        {!renderMap && <div className={styles.mapTopline}><span className={styles.kicker}>EXPLORE A NEIGHBOURHOOD</span><span className={styles.mapStatus}>Map integration pending</span></div>}
        {/* The map's search replaces this picker, but neither is available without a Mapbox token. */}
        {(!renderMap || !MAPBOX_TOKEN) && selection && activeSet && <div className={styles.locationControls}>
          <label>Neighbourhood<select aria-label="Neighbourhood" value={selection.geographyId} onChange={e => setSelection({ ...selection, geographyId: e.target.value })}>{activeSet.neighbourhoods.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
        </div>}
        {!renderMap && <div className={styles.standalonePlaces}>{placesOverlay}</div>}
        {renderMap ? <div className={styles.mapSlot}>{renderMap(viewSelection, updateSelection, { year, hasCensus, photoGroups, onPhotoViewport, placesOverlay, placesExpanded: sidebar !== "collapsed", collapsePlaces: () => changePlacesMode("collapsed") })}</div> : loadError ? <div className={styles.mapMessage} role="alert"><h1>Data is unavailable</h1><p>{loadError}</p><button className={styles.secondaryButton} onClick={() => window.location.reload()}>Try again</button></div> : !selection ? <div className={styles.mapMessage} role="status">Loading neighbourhoods…</div> : <div className={styles.mapMessage}>
          <span className={styles.mapPlaceholderMark} aria-hidden="true">⌖</span><span className={styles.kicker}>A SPACE FOR EXPLORATION</span><h2>The map belongs here.</h2><p>Explore housing in the details panel.<br />The shared map will connect here when it is ready.</p><span className={styles.placeholderTag}>Housing data connected <span aria-hidden="true">✓</span></span>
        </div>}
        <div className={styles.mapDock}>
          {selection && activeSet && <div className={styles.dockRow}>
            <div className={styles.selectedCard}>
              <div className={styles.selectedPlaceName}><span className={styles.rustKicker}>SELECTED PLACE</span><strong>{selectedPlace?.name}</strong></div>
              <button type="button" className={styles.secondaryButton} onClick={addSelected}
                disabled={!hasCensus || !selectedPlace || isSaved || saved.length >= 5}
                title={!hasCensus ? "Choose a Census year to add this place" : undefined}>
                {isSaved ? "Added to compare ✓" : saved.length >= 5 ? "5 places saved" : "Add to compare"}
              </button>
            </div>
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
        {!hideDetails && !detailsCollapsed && <PanelResizeHandle />}
      </section>
      {!hideDetails && <div className={styles.detailsColumn}>
        <button
          type="button"
          className={detailsCollapsed ? styles.detailsRailToggle : styles.sidebarCollapse}
          aria-label={detailsCollapsed ? "Expand neighbourhood details" : "Collapse neighbourhood details"}
          aria-expanded={!detailsCollapsed}
          aria-controls="explorer-details-content"
          onClick={() => setDetailsCollapsed(collapsed => !collapsed)}
        >
          {detailsCollapsed && <span aria-hidden="true">Details</span>}
          {/* eslint-disable-next-line @next/next/no-img-element -- local Figma icon */}
          <img className={detailsCollapsed ? undefined : styles.mirrorChevron} src="/icons/explorer/collapse.svg" width={detailsCollapsed ? 24 : 20} height={detailsCollapsed ? 24 : 20} alt="" />
        </button>
        <div id="explorer-details-content" className={styles.detailsContent} hidden={detailsCollapsed}>
          {profile ? acrossTime
            ? <AcrossTimePanel key={profile.geography.id} profile={profile} onCompare={addSelected} onAskTeacher={openTeacher} saved={isSaved} limitReached={saved.length >= 5} />
            : <NeighbourhoodDetailsPanel profile={profile} catalog={catalog} saved={isSaved} limitReached={saved.length >= 5} onCompare={addSelected} onAskTeacher={openTeacher} />
            : <aside className={styles.detailsPanel}>
                <div className={styles.panelScroll} role={error ? 'alert' : 'status'}>
                  <span className={styles.kicker}>NEIGHBOURHOOD DETAILS</span>
                  <h2>{error ? 'Could not load this selection' : loadError ? 'Waiting for published data' : 'Loading housing data…'}</h2>
                  <p>{error || loadError || 'Finding the selected Census period and its sources.'}</p>
                  {error && <button className={styles.secondaryButton} onClick={() => setSelection(s => s ? { ...s } : null)}>Try again</button>}
                </div>
              </aside>}
        </div>
      </div>}
    </main>

  </div>;
}
