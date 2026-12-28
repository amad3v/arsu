import { createSignal, onCleanup } from 'solid-js';

import { passwordWait } from '@api';
import { isAppError } from '@api/lib';

import type { Accessor } from 'solid-js';

export interface PasswordWait {
  /** The master password can't be tried yet: keep the submit button disabled. */
  waiting: Accessor<boolean>;
  /** What to show on the password field meanwhile, or null. */
  message: Accessor<string | null>;
  /** The submit button's label: `label`, or how long is left. */
  buttonLabel: (label: string) => string;
  /** Reads how long is left, and counts it down. Never rejects. */
  refresh: () => Promise<void>;
  /**
   * Tell it of every failed check. Returns whether that was all there is to
   * say about it: the password wasn't tried, and `message` says why.
   */
  onFailure: (err: unknown) => boolean;
}

/**
 * The wait the backend imposes after too many wrong master passwords
 * (crates/cmd/src/state/attempts.rs). It is only shown here: the backend
 * keeps the time, and is asked again each second of it.
 */
export function createPasswordWait(): PasswordWait {
  const [seconds, setSeconds] = createSignal(0);
  const waiting = () => seconds() > 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  async function refresh() {
    let left = 0;
    try {
      left = await passwordWait();
    } catch {
      // Not shown, then: the backend still refuses the password.
    }
    if (disposed) return;
    clearTimeout(timer);
    setSeconds(left);
    if (left > 0) timer = setTimeout(() => void refresh(), 1000);
  }

  onCleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });

  return {
    waiting,
    // Without the time left: a screen reader would read it out each second.
    message: () => (waiting() ? 'Too many wrong passwords. Wait before you try again.' : null),
    buttonLabel: (label) => (waiting() ? `Try again in ${clock(seconds())}` : label),
    refresh,
    onFailure: (err) => {
      const refused = isAppError(err, 'TooManyAttempts');
      if (refused || isAppError(err, 'WrongPassword')) void refresh();
      return refused;
    },
  };
}

/** "4:05" */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
