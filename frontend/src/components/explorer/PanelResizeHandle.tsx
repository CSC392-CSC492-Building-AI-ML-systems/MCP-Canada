import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import styles from "./explorer.module.css";

const MIN_WIDTH = 240;

function panelElements(divider: HTMLDivElement) {
  const map = divider.parentElement;
  return { workspace: map?.parentElement, sidebar: map?.nextElementSibling };
}

// The grid uses the same cap, reserving space for the map.
function maxWidth() {
  return Math.max(MIN_WIDTH, Math.floor((window.innerWidth - 240) / 2));
}

export function PanelResizeHandle() {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const [width, setWidth] = useState<number>();
  const [max, setMax] = useState<number>();
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const divider = handle.current;
    const map = divider?.parentElement;
    const workspace = map?.parentElement;
    if (!divider || !map || !workspace || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const sidebar = panelElements(divider).sidebar;
      if (sidebar) setWidth(Math.round(sidebar.getBoundingClientRect().width));
      setMax(maxWidth());
    });
    observer.observe(map);
    observer.observe(workspace);
    return () => observer.disconnect();
  }, []);

  function resize(divider: HTMLDivElement, size: number) {
    const clamped = Math.min(maxWidth(), Math.max(MIN_WIDTH, Math.round(size)));
    panelElements(divider).workspace?.style.setProperty("--requested-details-width", `${clamped}px`);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const divider = event.currentTarget;
    const sidebar = panelElements(divider).sidebar;
    if (!sidebar) return;
    event.preventDefault();
    divider.focus();
    divider.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: sidebar.getBoundingClientRect().width };
    setDragging(true);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start?.pointerId !== event.pointerId) return;
    resize(event.currentTarget, start.startWidth + start.startX - event.clientX);
  }

  function stopDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const divider = event.currentTarget;
    const sidebar = panelElements(divider).sidebar;
    if (!sidebar) return;
    const current = sidebar.getBoundingClientRect().width;
    const step = event.shiftKey ? 48 : 16;
    const sizes: Record<string, number | undefined> = {
      ArrowLeft: current + step,
      ArrowRight: current - step,
      Home: MIN_WIDTH,
      End: maxWidth(),
    };
    const size = sizes[event.key];
    if (size === undefined) return;
    event.preventDefault();
    resize(divider, size);
  }

  return <div
    ref={handle}
    className={styles.resizeHandle}
    role="separator"
    tabIndex={0}
    aria-label="Resize neighbourhood details panel"
    aria-orientation="vertical"
    aria-valuemin={MIN_WIDTH}
    aria-valuemax={max}
    aria-valuenow={width}
    aria-valuetext={width === undefined ? undefined : `${width} pixels`}
    data-dragging={dragging}
    onPointerDown={startDrag}
    onPointerMove={moveDrag}
    onPointerUp={stopDrag}
    onPointerCancel={stopDrag}
    onLostPointerCapture={stopDrag}
    onKeyDown={resizeWithKeyboard}
  />;
}
