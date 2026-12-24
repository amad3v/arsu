// jsdom runs no CSS animation, so a closed dialog leaves at once. This makes
// one stay on screen, mid-exit, as it does in the app.

import { vi } from 'vitest';

/**
 * Gives closing elements an exit animation that never ends. Returns the
 * function that takes it away again.
 */
export function holdExitAnimations(): () => void {
  const real = window.getComputedStyle.bind(window);
  const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
    Object.defineProperty(real(element, pseudo), 'animationName', {
      configurable: true,
      get: () => (element.getAttribute('data-state') === 'closed' ? 'exit' : 'enter'),
    }),
  );
  return () => spy.mockRestore();
}
