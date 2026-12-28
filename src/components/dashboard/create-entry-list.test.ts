import { createRoot } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { appError, deferred, mockCommands } from '@cpt/testing/ipc';
import { toaster } from '@cpt/toaster';

import { createEntryList } from './create-entry-list';

import type { EntryList } from './create-entry-list';
import type { EntrySummary } from '@app-types/api';

function entry(id: string, issuer: string | null = null): EntrySummary {
  return {
    id,
    issuer,
    accountLabel: `account-${id}`,
    otpType: 'totp',
    digits: 6,
    period: 30,
    groupId: null,
  };
}

/** Lets pending IPC promises settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(onLocked = vi.fn()): { list: EntryList; dispose: () => void } {
  return createRoot((dispose) => ({ list: createEntryList({ onLocked }), dispose }));
}

describe('createEntryList', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads the entries at once', async () => {
    mockCommands({ list_entries: () => [entry('a'), entry('b')], list_groups: () => [] });
    const { list, dispose } = mount();
    expect(list.state.status).toBe('loading');

    await settle();
    expect(list.state.status).toBe('ready');
    expect(list.state.entries.map((e) => e.id)).toEqual(['a', 'b']);
    dispose();
  });

  it('loads the groups with the entries', async () => {
    mockCommands({
      list_entries: () => [entry('a')],
      list_groups: () => [{ id: 'work', name: 'Work', folded: false }],
    });

    await createRoot(async (dispose) => {
      const list = createEntryList({ onLocked: vi.fn() });
      await vi.waitFor(() => expect(list.state.status).toBe('ready'));
      expect(list.state.groups).toEqual([{ id: 'work', name: 'Work', folded: false }]);
      dispose();
    });
  });

  it('keeps the groups by name, as the user reads it, whatever their ids', async () => {
    // As the backend lists them: by id.
    const answer = ['Team 10', 'Team 2', 'Work', 'Écoles'].map((name) => ({
      id: name.toLowerCase(),
      name,
    }));
    mockCommands({ list_entries: () => [], list_groups: () => answer });
    const { list, dispose } = mount();
    await settle();

    expect(list.state.groups.map((group) => group.name)).toEqual([
      'Écoles',
      'Team 2',
      'Team 10',
      'Work',
    ]);
    dispose();
  });

  it('keeps each entry object across refreshes, so rows keep their state', async () => {
    const answers = [
      [entry('a'), entry('b')],
      [entry('a', 'Renamed'), entry('b'), entry('c')],
    ];
    mockCommands({ list_entries: () => answers.shift(), list_groups: () => [] });
    const { list, dispose } = mount();
    await settle();
    const [a, b] = list.state.entries;

    await list.refresh();
    expect(list.state.entries.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(list.state.entries[0]).toBe(a);
    expect(list.state.entries[1]).toBe(b);
    expect(list.state.entries[0].issuer).toBe('Renamed');
    dispose();
  });

  it('ignores an answer that arrives after a newer one', async () => {
    const slow = deferred<EntrySummary[]>();
    const answers: (() => unknown)[] = [() => [], () => slow.promise, () => [entry('new')]];
    mockCommands({ list_entries: () => answers.shift()?.(), list_groups: () => [] });
    const { list, dispose } = mount();
    await settle();

    const older = list.refresh();
    await list.refresh();
    slow.resolve([entry('old')]);
    await older;

    expect(list.state.entries.map((e) => e.id)).toEqual(['new']);
    dispose();
  });

  it('reports a failed first load, and loads again on retry', async () => {
    const answers: (() => unknown)[] = [
      () => {
        throw appError('StorageIo', 'disk on fire');
      },
      () => [entry('a')],
    ];
    mockCommands({ list_entries: () => answers.shift()?.(), list_groups: () => [] });
    const { list, dispose } = mount();
    await settle();
    expect(list.state.status).toBe('failed');
    expect(list.state.error).toBe('disk on fire');

    const retry = list.refresh();
    expect(list.state.status).toBe('loading');
    await retry;
    expect(list.state.status).toBe('ready');
    expect(list.state.error).toBeNull();
    dispose();
  });

  it('keeps the list and says so when a later refresh fails', async () => {
    const toast = vi.spyOn(toaster, 'create');
    const answers: (() => unknown)[] = [
      () => [entry('a')],
      () => {
        throw appError('StorageIo', 'disk on fire');
      },
    ];
    mockCommands({ list_entries: () => answers.shift()?.(), list_groups: () => [] });
    const { list, dispose } = mount();
    await settle();

    await list.refresh();
    expect(list.state.status).toBe('ready');
    expect(list.state.entries.map((e) => e.id)).toEqual(['a']);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', description: 'disk on fire' }),
    );
    dispose();
  });

  it('keeps the entries and the groups when only the groups fail to refresh', async () => {
    const toast = vi.spyOn(toaster, 'create');
    const entryAnswers = [[entry('a')], [entry('a'), entry('b')]];
    const groupAnswers: (() => unknown)[] = [
      () => [{ id: 'work', name: 'Work', folded: false }],
      () => {
        throw appError('StorageIo', 'disk on fire');
      },
    ];
    mockCommands({
      list_entries: () => entryAnswers.shift(),
      list_groups: () => groupAnswers.shift()?.(),
    });
    const { list, dispose } = mount();
    await settle();

    await list.refresh();
    expect(list.state.status).toBe('ready');
    expect(list.state.entries.map((e) => e.id)).toEqual(['a']);
    expect(list.state.groups).toEqual([{ id: 'work', name: 'Work', folded: false }]);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', description: 'disk on fire' }),
    );
    dispose();
  });

  it('hands a locked vault over to the caller', async () => {
    mockCommands({
      list_entries: () => {
        throw appError('Locked');
      },
      list_groups: () => [],
    });
    const onLocked = vi.fn();
    const { dispose } = mount(onLocked);
    await settle();

    expect(onLocked).toHaveBeenCalledOnce();
    dispose();
  });

  it('saves the folded groups one change after the other, even after one that failed', async () => {
    const first = deferred<null>();
    const answers = [() => first.promise, () => null];
    const calls = mockCommands({
      list_entries: () => [],
      list_groups: () => [],
      fold_groups: () => answers.shift()?.(),
    });
    const saved = () => calls.filter(({ cmd }) => cmd === 'fold_groups').map(({ args }) => args);
    const { list, dispose } = mount();

    list.saveFolded(['work']);
    list.saveFolded([]);
    await settle();
    expect(saved()).toEqual([{ groupIds: ['work'] }]);

    first.reject(appError('StorageIo', 'disk full'));
    await settle();
    expect(saved()).toEqual([{ groupIds: ['work'] }, { groupIds: [] }]);
    dispose();
  });
});
