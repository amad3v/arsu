import { onCleanup } from 'solid-js';

import { moveEntries } from '@api';
import { errorMessage, isAppError } from '@api/lib';
import { entrySubtitle, entryTitle } from '@cpt/entry-card/entry-names';
import { toaster } from '@cpt/toaster';

import type { EntrySummary, Group } from '@app-types/api';
import type { EntryList } from '@cpt/dashboard/create-entry-list';
import type { JSX } from 'solid-js';

/** How long Undo stays: twice a plain toast, to notice the slip, read and reach for it. */
const UNDO_MS = 10_000;

export interface LeaveGroupOptions {
  list: EntryList;
  /** The vault is locked. */
  onLocked: () => void;
  /** The account left its group, or went back to it, and the list shows it. */
  onMoved?: (entryId: string) => void;
}

export interface LeaveGroup {
  /** The group an account is in, if any. Reactive. */
  groupOf: (entry: EntrySummary) => Group | undefined;
  /**
   * Takes an account out of its group at once: nothing asks first, as a toast
   * offers to undo it. Does nothing for an account without a group.
   */
  leave: (entry: EntrySummary) => Promise<void>;
  /** Takes back the offer to undo if it is for this account, which has since moved on. */
  withdrawUndoFor: (entryId: string | undefined) => void;
}

/** Leaving a group, with one Undo at a time, for as long as the calling dashboard lives. */
export function createLeaveGroup(options: LeaveGroupOptions): LeaveGroup {
  // The last toast that offered Undo, on screen or gone.
  let undo: { toast: string; entryId: string } | null = null;
  // The toast outlives the dashboard, but Undo needs the vault it was offered in.
  let unmounted = false;
  onCleanup(() => {
    unmounted = true;
    withdrawUndo();
  });

  const groupOf = (entry: EntrySummary) =>
    options.list.state.groups.find((group) => group.id === entry.groupId);

  /** Whether the account was moved, and the dashboard is still there. */
  async function move(entryId: string, groupId: string | null): Promise<boolean> {
    try {
      await moveEntries([entryId], groupId);
      await options.list.refresh();
    } catch (err) {
      if (isAppError(err, 'Locked')) {
        options.onLocked();
      } else {
        toaster.create({
          type: 'error',
          title: "The account couldn't be moved",
          description: errorMessage(err),
        });
      }
      return false;
    }
    if (unmounted) return false;
    options.onMoved?.(entryId);
    return true;
  }

  async function leave(entry: EntrySummary) {
    const group = groupOf(entry);
    if (group === undefined) return;
    // Read before the refresh changes them: both are store objects.
    const entryId = entry.id;
    const groupId = group.id;
    const provider = entryTitle(entry);
    const account = entrySubtitle(entry);
    const left = `left ${group.name}`;

    if (!(await move(entryId, null))) return;
    withdrawUndo();
    const toast = toaster.create({
      type: 'info',
      // The space is for screen readers: "GitHub", then "alice left Work".
      title: line(provider),
      description: account === null ? line(left) : [line(account), ' ', line(left)],
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void move(entryId, groupId) },
    });
    undo = { toast, entryId };
  }

  function withdrawUndo() {
    if (undo !== null) toaster.dismiss(undo.toast);
    undo = null;
  }

  function withdrawUndoFor(entryId: string | undefined) {
    if (entryId === undo?.entryId) withdrawUndo();
  }

  return { groupOf, leave, withdrawUndoFor };
}

/** A line of the toast, cut short rather than wrapped. */
function line(text: string): JSX.Element {
  return <span class={'block truncate'}>{text}</span>;
}
