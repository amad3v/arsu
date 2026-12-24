import { createComputed, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';

import type { Accessor } from 'solid-js';

const UNFOLD_MS = 200;
const FOLD_MS = 150;

export interface FoldOptions {
  isOpen: Accessor<boolean>;
  /** Asked at each change: whether to animate it. */
  animates: () => boolean;
}

export interface Fold {
  /** Closed, with its content gone; it is still there while folding. */
  closed: Accessor<boolean>;
  /** On its way to closed. */
  folding: Accessor<boolean>;
  /** The element that folds. Its content is a single child, which has any padding. */
  ref: (element: HTMLElement) => void;
}

/**
 * Folds an element up and down. Opening and closing without animation take
 * effect at once, before the call that caused them returns.
 *
 * With the Web Animations API: CSS can't animate to an element's own height in
 * the older WebViews, and an animation cut short is to go on from there.
 */
export function createFold(options: FoldOptions): Fold {
  const isOpen = createMemo(() => options.isOpen());
  const [state, setState] = createSignal<'open' | 'folding' | 'closed'>(
    isOpen() ? 'open' : 'closed',
  );
  let element: HTMLElement | undefined;
  let running: Animation | null = null;
  /** The height to go on from; null for a change without animation. */
  let from: number | null = null;

  function stop() {
    running?.cancel();
    running = null;
    if (element !== undefined) element.style.overflow = '';
  }

  // Not an effect: by then the content would already be gone.
  createComputed(
    on(
      isOpen,
      (open) => {
        const animated =
          options.animates() && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const closed = state() === 'closed';
        from = animated ? (closed ? 0 : (element?.getBoundingClientRect().height ?? 0)) : null;
        stop();
        if (open) setState('open');
        else setState(animated ? 'folding' : 'closed');
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      state,
      (next) => {
        if (element === undefined || from === null) return;
        const to = next === 'open' ? element.getBoundingClientRect().height : 0;
        element.style.overflow = 'hidden';
        // Where supported (else it is ignored): `hidden` still scrolls when the
        // focus moves to an account not yet unfolded, which shifts the rest.
        element.style.overflow = 'clip';
        running = element.animate([{ height: `${from}px` }, { height: `${to}px` }], {
          duration: next === 'open' ? UNFOLD_MS : FOLD_MS,
          easing: getComputedStyle(element).getPropertyValue('--ease-out-strong') || 'ease-out',
          // Until its content is gone, below, or it would show for a moment.
          fill: 'forwards',
        });
        from = null;
        running.onfinish = () => {
          if (next === 'folding') setState('closed');
          stop();
        };
      },
      { defer: true },
    ),
  );

  onCleanup(stop);

  return {
    closed: () => state() === 'closed',
    folding: () => state() === 'folding',
    ref: (target) => {
      element = target;
    },
  };
}
