import { createRoot, createSignal } from 'solid-js';
import { describe, expect, it } from 'vitest';

import { createEntrySections, groupEntries } from './sections';

import type { EntrySummary, Group } from '@app-types/api';

const groups: Group[] = [
  { id: 'écoles', name: 'Écoles' },
  { id: 'work', name: 'Work' },
];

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

const items = [item('a', 'work'), item('b', null), item('c', 'gone')];

function setup(startOneOpen: boolean, startItems = items, startGroups = groups) {
  return createRoot(() => {
    const [searching, setSearching] = createSignal(false);
    const [oneOpen, setOneOpen] = createSignal(startOneOpen);
    const [vault, setVault] = createSignal({ items: startItems, groups: startGroups });
    const view = createEntrySections({
      items: () => vault().items,
      groups: () => vault().groups,
      oneOpen,
      searching,
    });
    const shown = () => view.shown().map(({ entry }) => entry.id);
    const open = () =>
      view
        .sections()
        .filter(({ value }) => view.openValues().includes(value))
        .map(({ group }) => group.name);
    return { view, setSearching, setOneOpen, setVault, shown, open };
  });
}

const ids = (own: readonly { entry: EntrySummary }[]) => own.map(({ entry }) => entry.id);

describe('groupEntries', () => {
  it('splits off the accounts without a group, and the empty groups', () => {
    const { sections, loose, emptyGroups } = groupEntries(items, groups);
    expect(sections.map(({ group, items: own }) => [group.name, ids(own)])).toEqual([
      ['Work', ['a']],
    ]);
    expect(ids(loose)).toEqual(['b', 'c']);
    expect(emptyGroups.map(({ name }) => name)).toEqual(['Écoles']);
  });

  it('is only a plain list without groups', () => {
    expect(groupEntries(items, [])).toEqual({ sections: [], loose: items, emptyGroups: [] });
  });

  it('gives values fit for a DOM id', () => {
    const { sections } = groupEntries([item('a', 'my bank')], [{ id: 'my bank', name: 'My bank' }]);
    expect(sections[0].value).not.toMatch(/\s/);
  });
});

describe('createEntrySections', () => {
  it('starts with every group open, or only the first that has accounts', () => {
    expect(setup(false, HOME_AND_WORK, [home, work]).open()).toEqual(['Home', 'Work']);
    // Écoles, the first, is empty.
    expect(setup(true).open()).toEqual(['Work']);
  });

  it('always shows the accounts without a group, after the others', () => {
    const { view, shown } = setup(true);
    expect(shown()).toEqual(['a', 'b', 'c']);
    view.setOpen([]);
    expect(shown()).toEqual(['b', 'c']);
  });

  it('searches in collapsed groups, showing only those with a match', () => {
    const { view, setSearching, shown } = setup(false);
    view.setOpen([]);
    expect(shown()).toEqual(['b', 'c']);
    expect(view.emptyGroups()).toHaveLength(1);

    setSearching(true);
    expect(shown()).toEqual(['a', 'b', 'c']);
    expect(view.emptyGroups()).toEqual([]);
  });

  it('reveals an account by opening its group, if it has one', () => {
    const { view, open } = setup(true);
    view.setOpen([]);
    view.reveal('b');
    expect(open()).toEqual([]);
    view.reveal('a');
    expect(open()).toEqual(['Work']);
    view.reveal('b');
    expect(open()).toEqual(['Work']);
  });

  it('leaves the open groups as they were after a search', () => {
    const { view, setSearching, open } = setup(false, HOME_AND_WORK, [home, work]);
    view.setOpen(['work']);
    setSearching(true);
    view.setOpen([]);
    setSearching(false);
    expect(open()).toEqual(['Work']);
  });
});

// A group's id is its lowercased name: a rename gives its accounts a new one.
const home: Group = { id: 'home', name: 'Home' };
const work: Group = { id: 'work', name: 'Work' };
const job: Group = { id: 'job', name: 'Job' };
const HOME_AND_WORK = [item('h', 'home'), item('w', 'work')];

describe('several sections open', () => {
  /** Work open, Home closed by the user. */
  function homeClosed() {
    const all = setup(false, HOME_AND_WORK, [home, work]);
    all.view.setOpen(['work']);
    expect(all.shown()).toEqual(['w']);
    return all;
  }

  it('keeps a renamed group open, and the closed one closed', () => {
    const { setVault, open } = homeClosed();
    setVault({ items: [item('h', 'home'), item('w', 'job')], groups: [home, job] });
    expect(open()).toEqual(['Job']);
  });

  it('shows the accounts a deleted group leaves behind', () => {
    const { setVault, open, shown } = homeClosed();
    setVault({ items: [item('h', 'home'), item('w', null)], groups: [home] });
    expect(open()).toEqual([]);
    expect(shown()).toEqual(['w']);
  });

  it('opens a group that was empty, even if it was closed before that', () => {
    const { setVault, open } = homeClosed();
    setVault({ items: [item('h', null), item('w', 'work')], groups: [home, work] });
    setVault({ items: HOME_AND_WORK, groups: [home, work] });
    expect(open()).toEqual(['Home', 'Work']);
  });

  it('opens a group added after a toggle', () => {
    const { setVault, open } = homeClosed();
    setVault({ items: [...HOME_AND_WORK, item('j', 'job')], groups: [home, job, work] });
    expect(open()).toEqual(['Job', 'Work']);
  });

  it('stays all closed after a refresh', () => {
    const { view, setVault, open } = homeClosed();
    view.setOpen([]);
    setVault({ items: [...HOME_AND_WORK], groups: [{ ...home }, { ...work }] });
    expect(open()).toEqual([]);
  });

  it('keeps an open section open when only one may be', () => {
    const { view, setOneOpen, open } = homeClosed();
    setOneOpen(true);
    expect(open()).toEqual(['Work']);

    setOneOpen(false);
    view.setOpen([]);
    setOneOpen(true);
    expect(open()).toEqual([]);
  });
});

describe('one section open', () => {
  /** Work open instead of Home, the first. */
  function workOpen() {
    const all = setup(true, HOME_AND_WORK, [home, work]);
    all.view.setOpen(['work']);
    expect(all.shown()).toEqual(['w']);
    return all;
  }

  it('opens the first section when the open group was renamed', () => {
    const { setVault, open } = workOpen();
    setVault({ items: [item('h', 'home'), item('w', 'job')], groups: [home, job] });
    expect(open()).toEqual(['Home']);
  });

  it('opens the first section when the open group was deleted', () => {
    const { setVault, open } = workOpen();
    setVault({ items: [item('h', 'home'), item('w', null)], groups: [home] });
    expect(open()).toEqual(['Home']);
  });

  it('leaves the open one open when a group is added', () => {
    const { setVault, open } = workOpen();
    setVault({ items: [...HOME_AND_WORK, item('j', 'job')], groups: [home, job, work] });
    expect(open()).toEqual(['Work']);
  });

  it('stays all closed after a refresh, even with a new group', () => {
    const { view, setVault, open } = workOpen();
    view.setOpen([]);
    setVault({ items: [...HOME_AND_WORK, item('j', 'job')], groups: [home, job, work] });
    expect(open()).toEqual([]);
  });

  it.each([[['Work']], [[]]])(
    'leaves %j open when an account moves into an empty group',
    (before) => {
      const loose = [item('h', null), item('w', 'work')];
      const { view, setVault, open } = setup(true, loose, [home, work]);
      view.setOpen(before.map((name) => name.toLowerCase()));
      expect(open()).toEqual(before);

      setVault({ items: HOME_AND_WORK, groups: [home, work] });

      expect(view.sections().map(({ group }) => group.name)).toEqual(['Home', 'Work']);
      expect(open()).toEqual(before);
    },
  );

  it('keeps the open section open when several may be', () => {
    const { view, setOneOpen, open } = setup(false, HOME_AND_WORK, [home, work]);
    view.setOpen(['home']);
    setOneOpen(true);
    view.setOpen(['work']);
    setOneOpen(false);
    expect(open()).toEqual(['Home', 'Work']);
  });
});
