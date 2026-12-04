"use client";
import type { CSSProperties, ReactNode } from "react";
import { FIRST_HISTORY_YEAR, LAST_HISTORY_YEAR } from "@/lib/historicalDates";
import styles from "./explorer.module.css";

export function CensusTimeline({ censusYears, year, onYearChange, photoStatus }: {
  censusYears: number[]; year: number; onYearChange: (year: number) => void; photoStatus?: ReactNode;
}) {
  const at = (y: number) => ({ "--p": (y - FIRST_HISTORY_YEAR) / (LAST_HISTORY_YEAR - FIRST_HISTORY_YEAR) }) as CSSProperties;
  const marks = [...new Set([FIRST_HISTORY_YEAR, ...censusYears.filter(y => y >= FIRST_HISTORY_YEAR && y <= LAST_HISTORY_YEAR), LAST_HISTORY_YEAR])].sort((a, b) => a - b);
  const hasCensus = censusYears.includes(year);
  return <section className={styles.timeline} aria-labelledby="timeline-title">
    <div className={styles.timelineHeading}>
      <h2 id="timeline-title" className={styles.timelineLabel}>TIME</h2>
      <span className={styles.timelineStatus} aria-live="polite">{hasCensus ? `${year} Census` : year}</span>
    </div>
    <div className={styles.scrubber} style={at(year)}>
      <div className={styles.timelineTrack} aria-hidden="true"><span /></div>
      <input className={styles.timelineSlider} type="range" min={FIRST_HISTORY_YEAR} max={LAST_HISTORY_YEAR} step={1} value={year}
        aria-label="Timeline year" aria-valuetext={hasCensus ? `${year} Census` : String(year)}
        onChange={event => onYearChange(Number(event.target.value))} />
    </div>
    <div className={styles.timelineYears} role="group" aria-label="Jump to a year">
      {marks.map(y => <button type="button" key={y} aria-pressed={y === year} onClick={() => onYearChange(y)} style={at(y)}>{y}</button>)}
    </div>
    {photoStatus && <div className={styles.timelinePhotos} role="status">{photoStatus}</div>}
  </section>;
}
