// The entry list's parts: a section per group that has accounts, the accounts
// without a group, and the empty groups; and which sections are open.

import {
  batch,
  createComputed,
  createEffect,
  createMemo,
  createSignal,
  on,
  untrack,
} from 'solid-js';

import type { Group } from '@app-types/api';
import type { HasEntry } from '@cpt/dashboard/entry-search';
import type { Accessor } from 'solid-js';

/** A group and its accounts, at least one. */
export interface EntrySection<T> {
  /** Names the section in the accordion; safe in a DOM id. */
  value: string;
  group: Group;
  items: T[];
}

export interface GroupedEntries<T> {
  sections: EntrySection<T>[];
  /** The accounts without a group: all of them when there are no groups. */
  loose: readonly T[];
  emptyGroups: Group[];
}

/**
 * Sorts `items` into `groups`, both kept in their order. An account whose
 * group isn't in `groups` counts as having none.
 */
export function groupEntries<T extends HasEntry>(
  items: readonly T[],
  groups: readonly Group[],
): GroupedEntries<T> {
  const all = groups.map((group) => ({
    value: encodeURIComponent(group.id),
    group,
    items: items.filter((item) => item.entry.groupId === group.id),
  }));
  const known = new Set<string | null>(groups.map((group) => group.id));
  return {
    sections: all.filter((section) => section.items.length > 0),
    loose: items.filter((item) => !known.has(item.entry.groupId)),
    emptyGroups: all.filter((section) => section.items.length === 0).map(({ group }) => group),
  };
}

export interface EntrySectionsSource<T> {
  /** The entries to list, searched and in order. */
  items: Accessor<readonly T[]>;
  groups: Accessor<readonly Group[]>;
  /** One section open at a time, rather than several. */
  oneOpen: Accessor<boolean>;
  searching: Accessor<boolean>;
  /** Told the ids of the folded groups each time they change, to remember them. */
  onFolded: (groupIds: readonly string[]) => void;
}

export interface EntrySections<T> {
  /** The groups that have accounts or, during a search, matches. */
  sections: Accessor<EntrySection<T>[]>;
  /** The accounts without a group: always on screen. */
  loose: Accessor<readonly T[]>;
  /** None during a search. */
  emptyGroups: Accessor<readonly Group[]>;
  openValues: Accessor<string[]>;
  /** Does nothing during a search, which opens every section. */
  setOpen: (values: string[]) => void;
  searching: Accessor<boolean>;
  /** The entries on screen, top to bottom: those of open sections, then the loose ones. */
  shown: Accessor<readonly T[]>;
  /** Opens the section an entry is in, if it is in one. */
  reveal: (entryId: string) => void;
}

export function createEntrySections<T extends HasEntry>(
  source: EntrySectionsSource<T>,
): EntrySections<T> {
  // With several open: the sections the user closed, so that a new one, such as
  // a renamed group (which gets a new id), is open.
  const [closed, setClosed] = createSignal<readonly string[]>([]);
  // With one open: that one, null when the user closed it, undefined at first.
  const [opened, setOpened] = createSignal<string | null>();

  const grouped = createMemo(() => groupEntries(source.items(), source.groups()));
  const sections = () => grouped().sections;
  const loose = () => grouped().loose;
  const emptyGroups = () => (source.searching() ? [] : grouped().emptyGroups);

  // The groups listed last. Only a new one says here whether it is folded, as
  // when the list is loaded or a group renamed: from then on, this decides.
  let known = new Set<string>();

  // A group that loses its last account is no longer closed, so that the next
  // one moved into it shows. A search only hides sections: it changes nothing.
  createComputed(() => {
    if (source.searching()) return;
    const folded = sections()
      .filter(({ group }) => group.folded && !known.has(group.id))
      .map((section) => section.value);
    known = new Set(source.groups().map((group) => group.id));
    const values = sections().map((section) => section.value);
    batch(() => {
      setClosed((before) => [...before, ...folded].filter((value) => values.includes(value)));
      if (folded.length > 0 && untrack(opened) === undefined) {
        setOpened(values.find((value) => !folded.includes(value)) ?? null);
      }
    });
  });

  const openValues = createMemo(() => {
    const values = sections().map((section) => section.value);
    // A match in a collapsed group would look like no match.
    if (source.searching()) return values;
    if (!source.oneOpen()) return values.filter((value) => !closed().includes(value));
    const one = opened();
    if (one === null) return [];
    // The first, too, when the open group is gone.
    return one !== undefined && values.includes(one) ? [one] : values.slice(0, 1);
  });
  const shown = createMemo(() => {
    const open = openValues();
    return [
      ...sections()
        .filter((section) => open.includes(section.value))
        .flatMap((section) => section.items),
      ...loose(),
    ];
  });

  const foldedIds = createMemo<readonly string[]>(
    (before) => {
      // Neither a search nor the first group, open until one is chosen, is a choice.
      if (source.searching() || (source.oneOpen() && opened() === undefined)) return before;
      const open = openValues();
      return sections()
        .filter((section) => !open.includes(section.value))
        .map(({ group }) => group.id);
    },
    [],
    { equals: (a, b) => a.length === b.length && a.every((id, index) => id === b[index]) },
  );
  createEffect(on(foldedIds, (ids) => source.onFolded(ids), { defer: true }));

  function setOpen(values: string[]) {
    if (source.searching()) return;
    // Each also keeps the other in step, for when the setting is switched.
    batch(() => {
      setOpened(values[0] ?? null);
      setClosed((before) =>
        (source.oneOpen() ? before : sections().map((section) => section.value)).filter(
          (value) => !values.includes(value),
        ),
      );
    });
  }

  function reveal(entryId: string) {
    const section = sections().find(({ items }) => items.some((item) => item.entry.id === entryId));
    if (section === undefined || openValues().includes(section.value)) return;
    setOpen(source.oneOpen() ? [section.value] : [...openValues(), section.value]);
  }

  return {
    sections,
    loose,
    emptyGroups,
    openValues,
    setOpen,
    searching: source.searching,
    shown,
    reveal,
  };
}
