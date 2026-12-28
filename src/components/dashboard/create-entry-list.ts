import { batch, untrack } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';

import { foldGroups, listEntries, listGroups } from '@api';
import { errorMessage, isAppError } from '@api/lib';
import { toaster } from '@cpt/toaster';

import { collator } from './entry-search';

import type { EntrySummary, Group } from '@app-types/api';

export interface EntryListState {
  /** 'loading' only until the first answer; later refreshes keep the list on screen. */
  status: 'loading' | 'ready' | 'failed';
  /**
   * The active entries, in the order they were added. A refresh reconciles by
   * id, so an unchanged entry keeps its object and its row keeps its state
   * (an HOTP code on screen, a TOTP code's schedule).
   */
  entries: EntrySummary[];
  /** The account groups, by name. */
  groups: Group[];
  /** Why the list couldn't be loaded, while `status` is 'failed'. */
  error: string | null;
}

export interface EntryList {
  /** Reactive. */
  readonly state: Readonly<EntryListState>;
  /** Loads the list again. A failure after the first load is reported and leaves the list as it was. */
  refresh: () => Promise<void>;
  /** Remembers which groups are folded: these, and no other. */
  saveFolded: (groupIds: readonly string[]) => void;
}

export interface EntryListOptions {
  /** The vault is locked. */
  onLocked: () => void;
}

/** The vault's entries, loaded at once. */
export function createEntryList(options: EntryListOptions): EntryList {
  const [state, setState] = createStore<EntryListState>({
    status: 'loading',
    entries: [],
    groups: [],
    error: null,
  });
  // Only the latest refresh may write: an older answer arriving late is stale.
  let latest = 0;

  async function refresh() {
    const request = ++latest;
    const status = () => untrack(() => state.status);
    if (status() === 'failed') setState({ status: 'loading', error: null });

    try {
      const [entries, groups] = await Promise.all([listEntries(), listGroups()]);
      if (request !== latest) return;
      batch(() => {
        setState('entries', reconcile(entries, { key: 'id' }));
        const byName = [...groups].sort((a, b) => collator.compare(a.name, b.name));
        setState('groups', reconcile(byName, { key: 'id' }));
        setState({ status: 'ready', error: null });
      });
    } catch (err) {
      if (request !== latest) return;
      if (isAppError(err, 'Locked')) {
        options.onLocked();
      } else if (status() === 'ready') {
        toaster.create({
          type: 'error',
          title: "The entry list couldn't be refreshed",
          description: errorMessage(err),
        });
      } else {
        setState({ status: 'failed', error: errorMessage(err) });
      }
    }
  }

  // One after the other: the last choice must also be the last one saved.
  let folding = Promise.resolve();

  function saveFolded(groupIds: readonly string[]) {
    // Not worth a message: the list is as the user left it, until the next lock.
    folding = folding.then(() => foldGroups(groupIds)).catch(() => undefined);
  }

  void refresh();

  return { state, refresh, saveFolded };
}
