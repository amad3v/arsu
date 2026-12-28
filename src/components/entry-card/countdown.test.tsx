import { render, screen } from '@solidjs/testing-library';
import { describe, expect, it } from 'vitest';

import { Countdown } from './countdown';

/** The size classes of the seconds, the timer icon and the bar, with 4 seconds left. */
function sizes(large: boolean) {
  const { unmount } = render(() => (
    <Countdown expiresAt={Date.now() + 4000} period={30} now={Date.now()} large={large} />
  ));
  const seconds = screen.getByText('4s').parentElement;
  const elements = [seconds, seconds?.querySelector('i'), seconds?.nextElementSibling];
  const classes = elements.map((element) =>
    [...(element?.classList ?? [])].filter((name) => /^(text|size|h|w)-/.test(name)).sort(),
  );
  unmount();
  return classes;
}

describe('Countdown', () => {
  // Two sizes on one element are decided by their order in the sheet, where the
  // small text came last: a phone's seconds were as small as a computer's.
  it('has one size on each part, larger on a phone', () => {
    expect(sizes(false)).toEqual([['text-xs'], ['size-3.5'], ['h-1', 'w-10']]);
    expect(sizes(true)).toEqual([['text-base'], ['size-4.5'], ['h-1.5', 'w-14']]);
  });
});
