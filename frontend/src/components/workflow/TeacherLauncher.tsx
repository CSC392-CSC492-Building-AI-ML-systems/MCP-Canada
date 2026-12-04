import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import styles from "./workflow.module.css";

const DRAG_THRESHOLD = 6;

function positionPercent(position: number, availableSpace: number) {
  return availableSpace > 0 ? Math.min(100, Math.max(0, position / availableSpace * 100)) : 0;
}

export function TeacherLauncher({ hidden, onOpen }: { hidden: boolean; onOpen: () => void }) {
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | null>(null);
  const didDrag = useRef(false);

  function moveTo(button: HTMLButtonElement, left: number, top: number) {
    // Percentages of the available travel keep the whole button visible after a resize.
    setPosition({
      x: positionPercent(left, window.innerWidth - button.offsetWidth),
      y: positionPercent(top, window.innerHeight - button.offsetHeight),
    });
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const { left, top } = event.currentTarget.getBoundingClientRect();
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left, top };
    didDrag.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (start?.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!didDrag.current) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      didDrag.current = true;
      setDragging(true);
    }
    moveTo(event.currentTarget, start.left + dx, start.top + dy);
  }

  function stopDrag(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  }

  function moveWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    const horizontal = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
    const vertical = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
    if (!horizontal && !vertical) return;
    event.preventDefault();
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const step = event.shiftKey ? 48 : 16;
    moveTo(event.currentTarget, left + horizontal * step, top + vertical * step);
  }

  return <button
    type="button"
    className={styles.teacherLauncher}
    hidden={hidden}
    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
    data-dragging={dragging}
    style={position ? { left: `${position.x}%`, top: `${position.y}%`, bottom: "auto", transform: `translate(-${position.x}%, -${position.y}%)` } : undefined}
    onPointerDown={startDrag}
    onPointerMove={moveDrag}
    onPointerUp={stopDrag}
    onPointerCancel={stopDrag}
    onLostPointerCapture={stopDrag}
    onKeyDown={moveWithKeyboard}
    onClick={event => {
      if (didDrag.current && event.detail > 0) {
        didDrag.current = false;
        return;
      }
      onOpen();
    }}
  >✦ Ask the AI teacher</button>;
}
