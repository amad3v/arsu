import { fireEvent, render, screen, within } from '@solidjs/testing-library';
import { createSignal, For } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEntrySections, EntryGroups } from '.';

import type { EntrySummary, Group } from '@app-types/api';

const work: Group = { id: 'work', name: 'Work', folded: false };
const home: Group = { id: 'home', name: 'Home', folded: false };

function item(id: string, groupId: string | null): { entry: EntrySummary } {
  return {
    entry: {
      id,
      issuer: null,
      accountLabel: id,
      otpType: 'totp',
      digits: 6,
      period: 30,
      groupId,
    },
  };
}

function setup(startItems: { entry: EntrySummary }[], groups: Group[], oneOpen = false) {
  const [items, setItems] = createSignal(startItems);
  const [searching, setSearching] = createSignal(false);
  let reveal: (id: string) => void = () => undefined;
  const { container } = render(() => {
    const view = createEntrySections({
      items,
      groups: () => groups,
      oneOpen: () => oneOpen,
      searching,
      onFolded: () => undefined,
    });
    reveal = view.reveal;
    return (
      <EntryGroups
        view={view}
        oneOpen={oneOpen}
        action={(group) => <button type={'button'}>{`Add accounts to ${group().name}`}</button>}
        rows={(rows, label) => (
          <ul aria-label={label()}>
            <For each={rows()}>{(row) => <li>{row.entry.id}</li>}</For>
          </ul>
        )}
      />
    );
  });
  /** The headings, lists and separators, top to bottom. */
  const outline = () =>
    [...container.querySelectorAll('h2, ul, [data-separator]')].map((element) => {
      if (element.matches('ul')) return `list ${element.getAttribute('aria-label') ?? ''}`;
      return element.matches('h2') ? element.textContent : '---';
    });
  return { outline, setItems, setSearching, reveal };
}

describe('EntryGroups', () => {
  it('lists the groups with accounts, the accounts without a group, then the empty groups', () => {
    const { outline, setSearching } = setup([item('a', 'work'), item('b', null)], [home, work]);

    expect(outline()).toEqual(['Work1', 'list Work', '---', 'list Entries', 'Home0']);
    setSearching(true);
    expect(outline()).toEqual(['Work1', 'list Work', '---', 'list Entries']);
  });

  it('gives an empty group its action, and nothing to collapse', () => {
    setup([item('a', 'work')], [home, work]);

    const heading = screen.getByRole('heading', { level: 2, name: /^Home/ });
    expect(within(heading).queryByRole('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add accounts to Home' })).toBeTruthy();
  });

  it("tints a heading's whole row, under its action", () => {
    setup([item('a', 'work')], [work]);

    const heading = screen.getByRole('button', { name: /^Work/ });
    // The tint fills the closest positioned box: the one around the action too.
    expect(heading.classList).toContain('row-tint');
    expect(heading.classList).not.toContain('relative');
    const row = heading.closest('.relative.isolate');
    expect(row?.contains(screen.getByRole('button', { name: 'Add accounts to Work' }))).toBe(true);
    expect(heading.className).not.toMatch(/(^| )(hover|active|focus-visible):bg-/);
  });

  it('has no separator without a group above the plain list, or without that list', () => {
    expect(setup([item('b', null)], [home]).outline()).toEqual(['list Entries', 'Home0']);
    expect(setup([item('a', 'work')], [work]).outline()).toEqual(['Work1', 'list Work']);
  });

  it('is a plain list without groups', () => {
    expect(setup([item('b', null)], []).outline()).toEqual(['list Entries']);
  });

  it('keeps the rows in place when an account moves into an empty group, which opens', () => {
    const work1 = item('a', 'work');
    const loose = item('b', null);
    const { outline, setItems } = setup([work1, loose, item('c', null)], [home, work]);
    const rows = [screen.getByText('a'), screen.getByText('b')];

    setItems([work1, loose, item('c', 'home')]);

    expect(outline()).toEqual(['Home1', 'list Home', 'Work1', 'list Work', '---', 'list Entries']);
    expect([screen.getByText('a'), screen.getByText('b')]).toEqual(rows);
    expect(rows.every((row) => row.isConnected)).toBe(true);
  });
});

describe('folding', () => {
  /** An animation the test ends by hand, and what it was asked for. */
  interface FakeAnimation {
    heights: unknown[];
    cancel: () => void;
    onfinish: (() => void) | null;
  }
  let animations: FakeAnimation[];
  /** The height a fold has on screen; jsdom has no layout. */
  let height: number;
  let reducedMotion: boolean;

  beforeEach(() => {
    animations = [];
    height = 100;
    reducedMotion = false;
    vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
    vi.spyOn(Element.prototype, 'animate').mockImplementation((keyframes) => {
      const animation: FakeAnimation = {
        heights: (keyframes as Keyframe[]).map((frame) => frame.height),
        cancel: vi.fn(),
        onfinish: null,
      };
      animations.push(animation);
      return animation as unknown as Animation;
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ height }) as DOMRect,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** A click on a heading, as a user's: the accordion takes one once it has focus, a moment later. */
  async function toggle(name: RegExp) {
    const heading = screen.getByRole('button', { name });
    heading.focus();
    await new Promise((resolve) => setTimeout(resolve));
    fireEvent.click(heading);
    await new Promise((resolve) => setTimeout(resolve));
  }

  /** What folds. jsdom knows no `inert`, so it is only a property there. */
  const fold = (row: HTMLElement) => row.closest<HTMLElement>('[data-fold]');

  it('keeps the rows, out of reach, until a group has folded', async () => {
    setup([item('a', 'work')], [work]);
    expect(animations).toEqual([]);
    const row = screen.getByText('a');

    await toggle(/^Work/);
    expect(row.isConnected).toBe(true);
    expect(fold(row)?.inert).toBe(true);
    expect(animations[0].heights).toEqual(['100px', '0px']);
    // Not `hidden`, which would scroll to whatever gets the focus in it.
    expect(fold(row)?.style.overflow).toBe('clip');

    animations[0].onfinish?.();
    expect(screen.queryByText('a')).toBeNull();
    expect(screen.getByRole('button', { name: /^Work/ }).getAttribute('aria-expanded')).toBe(
      'false',
    );
  });

  it('turns back from where it is when toggled halfway', async () => {
    setup([item('a', 'work')], [work]);
    const row = screen.getByText('a');
    await toggle(/^Work/);

    height = 40;
    await toggle(/^Work/);
    expect(animations[0].cancel).toHaveBeenCalled();
    expect(animations[1].heights[0]).toBe('40px');
    // The same rows, usable again.
    expect(screen.getByText('a')).toBe(row);
    expect(fold(row)?.inert).toBeFalsy();
    animations[1].onfinish?.();
    expect(row.isConnected).toBe(true);

    await toggle(/^Work/);
    await toggle(/^Work/);
    await toggle(/^Work/);
    animations[animations.length - 1].onfinish?.();
    expect(screen.queryByText('a')).toBeNull();
  });

  it('folds the open group while another opens, with one open at a time', async () => {
    setup([item('a', 'home'), item('b', 'work')], [home, work], true);

    await toggle(/^Work/);

    expect(animations).toHaveLength(2);
    expect(fold(screen.getByText('a'))?.inert).toBe(true);
    expect(fold(screen.getByText('b'))?.inert).toBeFalsy();
  });

  it('moves at once for a search, an account that moves, or a new one shown', async () => {
    const a = item('a', 'work');
    const { setItems, setSearching, reveal } = setup([a, item('b', null)], [home, work]);
    await toggle(/^Work/);
    animations[0].onfinish?.();

    setSearching(true);
    expect(screen.getByText('a')).toBeTruthy();
    setSearching(false);
    expect(screen.queryByText('a')).toBeNull();
    setItems([a, item('b', 'home')]);
    expect(screen.getByText('b')).toBeTruthy();
    reveal('a');
    expect(screen.getByText('a')).toBeTruthy();

    expect(animations).toHaveLength(1);
  });

  it('opens at once when a new account is shown while its group folds', async () => {
    const { reveal } = setup([item('a', 'work')], [work]);
    await toggle(/^Work/);

    reveal('a');

    expect(animations).toHaveLength(1);
    expect(animations[0].cancel).toHaveBeenCalled();
    expect(fold(screen.getByText('a'))?.inert).toBeFalsy();
  });

  it('does not animate under reduced motion', async () => {
    reducedMotion = true;
    setup([item('a', 'work')], [work]);

    await toggle(/^Work/);

    expect(screen.queryByText('a')).toBeNull();
    expect(animations).toEqual([]);
  });
});
