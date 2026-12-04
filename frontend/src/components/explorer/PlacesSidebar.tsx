"use client";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import styles from "./explorer.module.css";

export type ExplorerPlace = {
  id: string; name: string; year: number; boundary: string;
  summary?: string; score?: number | null;
};
export type SidebarMode = "collapsed" | "saved" | "recommended";

/* eslint-disable @next/next/no-img-element -- fixed-size local Figma SVG assets */
export function PlacesSidebar({ mode, onModeChange, saved, recommended, selectedId, onSelect, onPreview, onRemove, onCompare, notice, rankingNote }: {
  mode: SidebarMode; onModeChange: (mode: SidebarMode) => void;
  saved: ExplorerPlace[]; recommended: ExplorerPlace[]; selectedId?: string;
  onSelect: (place: ExplorerPlace) => void; onPreview: (place: ExplorerPlace | null) => void;
  onRemove: (place: ExplorerPlace) => void; onCompare: (places: ExplorerPlace[]) => void; notice: ReactNode; rankingNote?: string;
}) {
  const focusAfterToggle = useRef(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelHover = () => clearTimeout(hoverTimer.current);
  useEffect(() => () => clearTimeout(hoverTimer.current), [mode]);

  function previewOnHover(place: ExplorerPlace) {
    cancelHover();
    hoverTimer.current = setTimeout(() => onPreview(place), 180);
  }
  function clearPreview() {
    cancelHover();
    onPreview(null);
  }

  function toggleList(nextMode: SidebarMode) {
    focusAfterToggle.current = true;
    onModeChange(nextMode);
  }
  function focusToggle(button: HTMLButtonElement | null) {
    if (!button || !focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    button.focus();
  }

  if (mode === "collapsed") return <button ref={focusToggle} type="button" className={styles.savedPill}
    aria-label={`Expand saved places, ${saved.length} saved`} aria-expanded={false} onClick={() => toggleList("saved")}>
    <img src="/icons/explorer/bookmark.svg" width={16} height={16} alt="" />
    <span className={styles.savedCountBadge}>{saved.length}</span>
    <span className={styles.savedPillLabel}>Saved</span>
    <img src="/icons/explorer/expand.svg" width={18} height={18} alt="" />
  </button>;
  const recommendations = mode === "recommended";
  const places = (recommendations ? recommended : saved).slice(0, 5);
  return <aside className={styles.placesSidebar} aria-label={recommendations ? "Recommended places" : "Saved places"}>
    <div className={styles.placesHeader}>
      <div className={styles.placesHeaderTop}>
        <h2>{recommendations ? "Recommended places" : "Saved places"}</h2>
        <button ref={focusToggle} type="button" className={styles.sidebarCollapse} aria-label="Collapse places list" aria-expanded={true}
          onClick={() => toggleList("collapsed")}><img src="/icons/explorer/collapse.svg" width={16} height={16} alt="" /></button>
      </div>
      <div className={styles.sidebarTabs} role="group" aria-label="Places list">
        <button type="button" aria-pressed={!recommendations} onClick={() => onModeChange("saved")}>Saved · {saved.length}</button>
        <button type="button" aria-pressed={recommendations} onClick={() => onModeChange("recommended")}>Recommended</button>
      </div>
    </div>
    <div className={styles.placesScroll}>
      {notice && <p className={styles.caption} role="status">{notice}</p>}
      {places.length ? <ul className={styles.placeList} onMouseLeave={clearPreview}>{places.map(place => <li key={`${place.id}:${place.year}`}>
        <button type="button" className={styles.placeCard} aria-pressed={selectedId === place.id} onClick={() => { cancelHover(); onSelect(place); }}
          onMouseEnter={() => previewOnHover(place)} onMouseLeave={cancelHover}
          onFocus={() => { cancelHover(); onPreview(place); }} onBlur={clearPreview}>
          <span><strong>{place.name}</strong><small>{place.summary ?? `${place.year} Census · ${place.boundary === "toronto-140" ? "Historical 140" : "Current 158"}`}</small></span>
          {place.score != null && <span className={styles.placeScore} aria-label={`Match score ${place.score} out of 100`}>{place.score}</span>}
        </button>
        {!recommendations && <button type="button" className={styles.removePlace} aria-label={`Remove ${place.name} ${place.year}`} title="Remove saved place" onClick={() => { clearPreview(); onRemove(place); }}><span aria-hidden="true">×</span></button>}
      </li>)}</ul> : !(recommendations && notice) && <div className={styles.sidebarEmpty}><h3>{recommendations ? "Your search, your places" : "Start your saved list"}</h3><p>{recommendations ? "No starting points are available yet. Update your profile or explore the map and save places yourself." : "Select a neighbourhood, then choose Add to compare in Details."}</p>{recommendations && <Link href="/housing/profile/">Personalize your search →</Link>}</div>}
      {recommendations && rankingNote && <details className={styles.rankingNote}>
        <summary>How matches are ranked</summary>
        <p>{rankingNote}</p>
      </details>}
    </div>
    <footer className={styles.sidebarFooter}>
      <button type="button" className={styles.primaryButton} disabled={places.length < 2} onClick={() => onCompare(places)}>{recommendations ? "Compare all recommended places →" : "Compare saved places →"}</button>
      <p className={styles.caption}>Up to 5 places · same period</p>
    </footer>
  </aside>;
}
