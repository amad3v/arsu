import { fireEvent, render, screen } from '@solidjs/testing-library';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSwipe } from './create-swipe';

import type { Swipe } from './create-swipe';

const onRight = vi.fn();
const onLeft = vi.fn();
const onClick = vi.fn();

beforeAll(() => {
  // jsdom has no pointer capture.
  Element.prototype.setPointerCapture = vi.fn();
});
afterAll(() => {
  Reflect.deleteProperty(Element.prototype, 'setPointerCapture');
});
beforeEach(() => {
  vi.clearAllMocks();
});

/** The first finger, at `clientX`. */
const touch = (clientX: number, clientY = 100) => ({
  clientX,
  clientY,
  pointerId: 1,
  isPrimary: true,
});

/** A touch from `from` through `to`, and the click the browser sends after it. */
function drag(from: [number, number], ...to: [number, number][]) {
  const row = screen.getByRole('button');
  const at = (point: [number, number]) => touch(...point);
  fireEvent.pointerDown(row, at(from));
  for (const point of to) fireEvent.pointerMove(row, at(point));
  fireEvent.pointerUp(row, at(to[to.length - 1] ?? from));
  fireEvent.click(row);
}

function renderRow(left: (() => void) | null = onLeft): Swipe {
  const swipe = createSwipe({ onRight: () => onRight, onLeft: () => left });
  render(() => (
    <div ref={swipe.ref}>
      <button type={'button'} onClick={onClick}>
        {'row'}
      </button>
    </div>
  ));
  return swipe;
}

describe('createSwipe', () => {
  it('leaves a tap alone', () => {
    renderRow();
    drag([200, 100], [204, 102]);
    expect(onClick).toHaveBeenCalledOnce();
    expect(onRight).not.toHaveBeenCalled();
  });

  it('tells right from left, and neither is a tap', () => {
    renderRow();
    drag([200, 100], [230, 100], [320, 104]);
    expect(onRight).toHaveBeenCalledOnce();
    drag([400, 100], [370, 100], [280, 96]);
    expect(onLeft).toHaveBeenCalledOnce();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('springs back from a short swipe, which is no tap either', () => {
    renderRow();
    drag([200, 100], [230, 100]);
    drag([200, 100], [320, 100], [202, 100]);
    expect(onRight).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('leaves scrolling, and the edges, to the system', () => {
    renderRow();
    drag([200, 100], [205, 140], [330, 145]);
    drag([10, 100], [150, 100]);
    expect(onRight).not.toHaveBeenCalled();
  });

  it('does nothing where there is no action', () => {
    renderRow(null);
    drag([400, 100], [370, 100], [280, 100]);
    expect(onLeft).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('lets a tap through right after a swipe that no click followed', () => {
    renderRow();
    const row = screen.getByRole('button');
    fireEvent.pointerDown(row, touch(200));
    fireEvent.pointerMove(row, touch(230));
    fireEvent.pointerUp(row, touch(230));
    drag([200, 100]);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('takes a touch from the edge for no tap once it moves', () => {
    renderRow();
    drag([10, 100], [150, 100]);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('drops a swipe the system takes over', () => {
    const swipe = renderRow();
    const row = screen.getByRole('button');
    fireEvent.pointerDown(row, touch(200));
    fireEvent.pointerMove(row, touch(320));
    expect(swipe.offset()).toBe(120);
    fireEvent.pointerCancel(row, touch(320));
    fireEvent.pointerUp(row, touch(320));
    expect(swipe.offset()).toBe(0);
    expect(onRight).not.toHaveBeenCalled();
  });

  it('follows the first finger only', () => {
    const swipe = renderRow();
    const row = screen.getByRole('button');
    const second = (clientX: number) => ({ ...touch(clientX), pointerId: 2, isPrimary: false });
    fireEvent.pointerDown(row, touch(200));
    fireEvent.pointerMove(row, touch(320));
    fireEvent.pointerDown(row, second(500));
    fireEvent.pointerMove(row, second(300));
    fireEvent.pointerUp(row, second(300));
    expect(swipe.offset()).toBe(120);
    expect(onRight).not.toHaveBeenCalled();
    fireEvent.pointerUp(row, touch(320));
    fireEvent.click(row);
    expect(onRight).toHaveBeenCalledOnce();
    expect(onLeft).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('leaves a mouse to click', () => {
    const swipe = renderRow();
    const row = screen.getByRole('button');
    fireEvent.pointerDown(row, { ...touch(200), pointerType: 'mouse' });
    // Released elsewhere, a mouse still moves over the row.
    fireEvent.pointerMove(row, { ...touch(320), pointerType: 'mouse' });
    expect(swipe.offset()).toBe(0);
  });
});
