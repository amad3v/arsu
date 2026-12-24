import { createMemo, createSignal } from 'solid-js';

import type { Accessor, Setter } from 'solid-js';

/**
 * What a dialog is about, kept after its owner clears it.
 *
 * A dialog such as "Delete GitHub (alice)?" opens when its owner sets a
 * subject and closes when the owner sets it back to null. The content stays
 * on screen while the exit animation plays, so it must keep showing the entry
 * it was opened for rather than blanking out. This follows `subject` while it
 * is set and keeps the last value once it is null.
 */
export function createDialogSubject<T>(subject: Accessor<T | null>): Accessor<T | null> {
  return createMemo<T | null>((previous) => subject() ?? previous, null);
}

export interface DialogOpening<T> {
  subject: T;
  /** Something is being saved: the dialog must neither close nor save again. */
  busy: Accessor<boolean>;
  setBusy: Setter<boolean>;
}

/**
 * The dialog's latest opening, kept like its subject. Each one is new, with
 * nothing busy, and content keyed on it starts over: also when the dialog
 * reopens while still sliding away, which Ark neither remounts nor reports.
 */
export function createDialogOpening<T>(
  subject: Accessor<T | null>,
): Accessor<DialogOpening<T> | null> {
  const current = createMemo(subject);
  return createDialogSubject(
    createMemo(() => {
      const value = current();
      if (value === null) return null;
      const [busy, setBusy] = createSignal(false);
      return { subject: value, busy, setBusy };
    }),
  );
}
