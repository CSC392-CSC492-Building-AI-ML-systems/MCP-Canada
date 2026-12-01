"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatPercent } from "../explorer/change";
import type { NeighbourhoodProfile } from "../explorer/types";
import { formatTick, niceScale, scoreRows, segments, trendSeries, trendYears, TREND_METRICS, type TrendMetric } from "./comparison-charts";
import type { Breakdown } from "./scoring";
import styles from "./charts.module.css";

const full = (n: number, money: boolean) => money
  ? new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(n)
  : n.toLocaleString("en-CA");

function Legend({ places }: { places: { id: string; name: string; color: string }[] }) {
  return <ul className={styles.legend} aria-label="Places">{places.map(p => <li key={p.id}><span className={styles.swatch} style={{ background: p.color }} aria-hidden="true" />{p.name}</li>)}</ul>;
}

/** Each place's Census indicator across every available year. A missing year breaks the line. */
export function TrendChart({ profiles, years: boundaryYears, sharedYear }: { profiles: NeighbourhoodProfile[]; years: number[]; sharedYear: number }) {
  const [metric, setMetric] = useState<TrendMetric>("cost");
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();
  const info = TREND_METRICS.find(m => m.key === metric)!;
  const years = useMemo(() => trendYears(profiles, boundaryYears), [profiles, boundaryYears]);
  const series = useMemo(() => trendSeries(profiles, metric, years), [profiles, metric, years]);
  const known = series.flatMap(s => s.points.flatMap(p => p.value === null ? [] : [p.value]));
  const missingEverywhere = years.filter((_, i) => series.every(s => s.points[i].value === null));
  const scale = niceScale(known);
  // Drawn at the container's real width, so text and dots keep their size on a phone.
  const hasData = known.length > 0;
  const plotRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = plotRef.current; if (!el) return;
    const measure = () => setW(Math.max(280, Math.round(el.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure); observer.observe(el);
    return () => observer.disconnect();
  }, [hasData]);
  const H = W < 480 ? 220 : 260, M = { top: 16, right: W < 480 ? 14 : 20, bottom: 30, left: 56 };
  const x = (year: number) => years.length < 2 ? (M.left + W - M.right) / 2 : M.left + (years.indexOf(year) / (years.length - 1)) * (W - M.left - M.right);
  const y = (v: number) => M.top + (1 - (v - scale.min) / (scale.max - scale.min)) * (H - M.top - M.bottom);
  const colW = years.length < 2 ? W - M.left - M.right : (W - M.left - M.right) / (years.length - 1);
  const hoverYear = hover === null ? null : years[hover];
  const tipLeft = hoverYear === null ? 0 : x(hoverYear) / W * 100;

  return <section className={styles.chartCard} aria-labelledby={titleId}>
    <div className={styles.chartHeader}>
      <div><h3 id={titleId}>{info.label}, across Census years</h3>
        <p className={styles.note}>Every place on one scale. The marked year is the shared period in the table above.</p></div>
      <div className={styles.toggle} role="group" aria-label="Indicator">{TREND_METRICS.map(m =>
        <button key={m.key} type="button" aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>{m.short}</button>)}</div>
    </div>
    <Legend places={series} />
    {!known.length ? <p className={styles.empty}>No published {info.short.toLowerCase()} values for these places in any Census year.</p> :
    <div className={styles.plot} ref={plotRef}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${info.label} by Census year for ${series.map(s => s.name).join(", ")}. Gaps mean the value is unavailable. Use the table below for every value.`} onMouseLeave={() => setHover(null)}>
        {scale.ticks.map(t => <g key={t}><line className={styles.grid} x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} /><text className={styles.tick} x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end">{formatTick(t, info.money)}</text></g>)}
        {years.map(yr => <text key={yr} className={yr === sharedYear ? styles.tickStrong : styles.tick} x={x(yr)} y={H - 8} textAnchor="middle">{yr}</text>)}
        {years.includes(sharedYear) && <line className={styles.shared} x1={x(sharedYear)} x2={x(sharedYear)} y1={M.top} y2={H - M.bottom} />}
        {hoverYear !== null && <line className={styles.crosshair} x1={x(hoverYear)} x2={x(hoverYear)} y1={M.top} y2={H - M.bottom} />}
        {series.map(s => <g key={s.id}>
          {segments(s.points).filter(run => run.length > 1).map((run, i) => <polyline key={i} className={styles.line} stroke={s.color} points={run.map(p => `${x(p.year)},${y(p.value)}`).join(" ")} />)}
          {s.points.map(p => p.value !== null && <circle key={p.year} className={styles.dot} fill={s.color} cx={x(p.year)} cy={y(p.value)} r={hoverYear === p.year ? 5.5 : 4} />)}
        </g>)}
        {years.map((yr, i) => <rect key={yr} className={styles.hit} x={x(yr) - colW / 2} y={M.top} width={colW} height={H - M.top - M.bottom}
          tabIndex={0} aria-label={`${yr}: ${series.map(s => { const v = s.points[i].value; return `${s.name} ${v === null ? "unavailable" : full(v, info.money)}`; }).join("; ")}`}
          onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />)}
      </svg>
      {hoverYear !== null && <div className={styles.tooltip} style={{ left: `${tipLeft}%`, transform: `translateX(${tipLeft > 60 ? "-100%" : "0"})` }} aria-hidden="true">
        <strong>{hoverYear} Census</strong>
        {series.map(s => { const pt = s.points[hover!]; return <div key={s.id} className={styles.tipRow}><span className={styles.swatch} style={{ background: s.color }} />{s.name}<b>{pt.value === null ? "—" : full(pt.value, info.money)}</b></div>; })}
      </div>}
    </div>}
    {known.length > 0 && missingEverywhere.length > 0 && <p className={styles.note}><strong>No {info.short.toLowerCase()} published for any of these places in {missingEverywhere.join(", ")}.</strong></p>}
    <p className={styles.note}>A gap or dash means no published value for that year, never zero; nothing is filled in between years. {info.money ? "Dollar values are nominal (not adjusted for inflation). Income is for the year before each Census. " : ""}Each place keeps the same boundary in every year; see Compare across time for how earlier years were matched to it.</p>
    <details className={styles.tableView}><summary>Show these values as a table</summary>
      <div className={styles.tableScroll}><table><caption className={styles.srOnly}>{info.label} by Census year</caption>
        <thead><tr><th scope="col">Place</th>{years.map(yr => <th key={yr} scope="col">{yr}</th>)}<th scope="col">Measured change</th></tr></thead>
        <tbody>{series.map(s => <tr key={s.id}><th scope="row">{s.name}</th>{s.points.map(p => <td key={p.year} title={p.value === null ? p.reason : undefined}>{p.value === null ? "—" : full(p.value, info.money)}</td>)}
          <td>{s.change && s.changeYears ? <>{s.change.absolute >= 0 ? "+" : "−"}{full(Math.abs(s.change.absolute), info.money)}{s.change.percent !== null && ` (${formatPercent(s.change.percent)})`}<small> {s.changeYears[0]}–{s.changeYears[1]}</small></> : "—"}</td></tr>)}</tbody>
      </table></div>
      <p className={styles.note}>Measured change is between each place&apos;s first and last available year. It shows what changed, not why.</p>
    </details>
  </section>;
}

/** The match score and each weighted factor, out of 100, for every place. No data means no bar. */
export function ScoreChart({ profiles, breakdowns }: { profiles: NeighbourhoodProfile[]; breakdowns: (Breakdown | null)[] }) {
  const rows = scoreRows(profiles, breakdowns);
  const titleId = useId();
  if (!rows.length) return null;
  return <section className={styles.chartCard} aria-labelledby={titleId}>
    <div className={styles.chartHeader}><div><h3 id={titleId}>Match score and factor scores</h3>
      <p className={styles.note}>Out of 100, from your profile. The same scores as the table above.</p></div></div>
    <Legend places={rows[0].bars} />
    <div className={styles.scoreGrid}>
      {rows.map(row => <div key={row.key} className={styles.scoreRow}>
        <div className={styles.scoreLabel}>{row.label}{row.weight !== null && <small>Your weight {row.weight}</small>}</div>
        {row.bars.every(b => b.value === null) ? <p className={styles.na}>n/a for every place · {row.bars[0].note}</p> :
        <div className={styles.bars} role="list" aria-label={row.label}>
          <div className={styles.axis} aria-hidden="true"><span style={{ left: "0%" }} /><span style={{ left: "50%" }} /><span style={{ left: "100%" }} /></div>
          {row.bars.map(b => <div key={b.id} className={styles.barLine} role="listitem" title={`${b.name}: ${b.value === null ? "n/a" : `${b.value} / 100`} · ${b.note}`}>
            <span className={styles.srOnly}>{b.name}: {b.value === null ? `not available, ${b.note}` : `${b.value} out of 100`}</span>
            {b.value === null ? <span className={styles.na} aria-hidden="true"><span className={styles.swatch} style={{ background: b.color }} />n/a</span>
              : <><span className={styles.bar} style={{ width: `${Math.max(b.value, 0.5)}%`, background: b.color }} aria-hidden="true" /><span className={styles.barValue} aria-hidden="true">{b.value}</span></>}
          </div>)}
        </div>}
      </div>)}
      <div className={styles.scoreRow} aria-hidden="true"><div /><div className={styles.scale}><span>0</span><span>50</span><span>100</span></div></div>
    </div>
    <p className={styles.note}>n/a means the factor has no data for that place, so it is left out of that place&apos;s match score, never counted as zero. Factors you weighted 0 are not shown.</p>
  </section>;
}
