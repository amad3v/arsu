import { createSignal, onCleanup } from 'solid-js';

import type { Accessor } from 'solid-js';

/** How far a finger moves before the touch is a swipe or a scroll, and no longer a tap. */
const SLOP_PX = 10;
/** How far a swipe goes to act on release; short of it, the row springs back. */
const COMMIT_PX = 80;
/** The screen's sides, where Android's back gesture starts. */
const EDGE_PX = 24;

export interface SwipeOptions {
  /** What a swipe to the right does; null for nothing. */
  onRight: Accessor<(() => void) | null>;
  onLeft: Accessor<(() => void) | null>;
}

export interface Swipe {
  /** How far the row is dragged, in px: positive to the right. */
  offset: Accessor<number>;
  /** The element that is swiped. Give it `touch-action: pan-y`. */
  ref: (element: HTMLElement) => void;
}

/**
 * Horizontal swipes on a row that is also a button. A touch that became a
 * swipe never clicks, even if it springs back: on an HOTP entry a stray click
 * would use a code up.
 */
export function createSwipe(options: SwipeOptions): Swipe {
  const [offset, setOffset] = createSignal(0);
  /** The touch being followed: from its start until it ends or turns out to be no swipe. */
  let start: { pointerId: number; x: number; y: number } | null = null;
  /** The last touch moved too far to be a tap. Kept after it ends, for the click that may follow. */
  let moved = false;

  function onDown(event: PointerEvent) {
    if (!event.isPrimary) return;
    // A swipe isn't always followed by a click: the next tap must not pay for it.
    moved = false;
    // A mouse only clicks, and may be released where this row doesn't hear of it.
    start =
      event.pointerType === 'mouse'
        ? null
        : { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function onMove(event: PointerEvent) {
    if (start?.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (!moved) {
      const dy = Math.abs(event.clientY - start.y);
      if (Math.abs(dx) < SLOP_PX && dy < SLOP_PX) return;
      moved = true;
      const atEdge = start.x <= EDGE_PX || start.x >= window.innerWidth - EDGE_PX;
      if (atEdge || dy >= Math.abs(dx)) {
        start = null; // The back gesture, or a scroll.
        return;
      }
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    const action = dx > 0 ? options.onRight() : options.onLeft();
    setOffset(action === null ? 0 : dx);
  }

  function onUp(event: PointerEvent) {
    if (start?.pointerId !== event.pointerId) return;
    const dx = offset();
    start = null;
    setOffset(0);
    if (dx >= COMMIT_PX) options.onRight()?.();
    else if (dx <= -COMMIT_PX) options.onLeft()?.();
  }

  function onCancel(event: PointerEvent) {
    if (start?.pointerId !== event.pointerId) return;
    start = null;
    setOffset(0);
  }

  function onClick(event: MouseEvent) {
    if (!moved) return;
    moved = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function ref(element: HTMLElement) {
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onCancel);
    // Capturing, to come before the button's own handler.
    element.addEventListener('click', onClick, { capture: true });
    onCleanup(() => {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onCancel);
      element.removeEventListener('click', onClick, { capture: true });
    });
  }

  return { offset, ref };
}
