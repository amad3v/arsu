// Android's Back button and back gesture for the overlays of the touch
// interface (pages, sheets, dialogs): Back closes the one on top, as in any
// Android app, rather than leaving the app with a dialog still open.
//
// The activity (MainActivity.kt) asks the page first, on every Back: it calls
// `window.__arsuBack()`, which closes the overlay on top and answers true, or
// answers false when none is open, and the activity then lets Android leave
// the app. This leaves the WebView's history alone: Android's WebView skips
// history entries a page adds by script, so Back through history could leave
// the app from an open page.

import { createEffect, createMemo, onCleanup } from 'solid-js';

import { toaster } from '@cpt/toaster';

import type { Accessor } from 'solid-js';

declare global {
  interface Window {
    /** Called by the Android activity on Back: true if it closed an overlay. */
    __arsuBack?: () => boolean;
  }
}

interface Overlay {
  close: () => void;
}

/** The open overlays, the one on top last. */
const open: Overlay[] = [];

/**
 * Closes the overlay on top; false when none is open. It stays on top until it
 * has closed: a dialog with a check still running refuses, and the next Back
 * must not close what is under it.
 */
function back(): boolean {
  if (open.length === 0) return false;
  open[open.length - 1].close();
  return true;
}

/**
 * Registers an open overlay; Back closes it while it is on top. Returns the
 * function to call once it has closed, however it closed.
 */
export function registerOverlay(close: () => void): () => void {
  window.__arsuBack = back;
  const overlay: Overlay = { close };
  open.push(overlay);

  return () => {
    const index = open.indexOf(overlay);
    // A second release finds nothing to remove.
    if (index !== -1) open.splice(index, 1);
  };
}

/**
 * Lets Back close an overlay while `isOpen` is true. `enabled` is read once:
 * the desktop interface has no Back button.
 */
export function createBackDismiss(
  isOpen: Accessor<boolean>,
  close: () => void,
  enabled: boolean,
): void {
  if (!enabled) return;
  createEffect(() => {
    if (!isOpen()) return;
    const release = registerOverlay(() => close());
    onCleanup(release);
  });
}

/**
 * A sheet or full-screen page of the touch interface: Back closes it, and
 * opening it dismisses the toasts on screen, which would cover it and take its
 * taps. The user has moved on; a toast that comes while it is open stays.
 * `enabled` is read once.
 */
export function createTouchOverlay(
  isOpen: Accessor<boolean>,
  close: () => void,
  enabled: boolean,
): void {
  if (!enabled) return;
  createBackDismiss(isOpen, close, enabled);
  // A memo, so that only an opening counts, not every change of what it reads.
  const opened = createMemo(isOpen);
  createEffect(() => {
    if (opened()) toaster.dismiss();
  });
}
