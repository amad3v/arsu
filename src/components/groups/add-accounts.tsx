import { createMemo, createSignal, For, Show } from 'solid-js';

import { moveEntries } from '@api';
import { errorMessage } from '@api/lib';
import { compareEntries } from '@cpt/dashboard/entry-search';
import { createDialogOpening } from '@cpt/dialog-subject';
import { entryLabel } from '@cpt/entry-label';
import { countLabel } from '@cpt/format';
import { Modal } from '@cpt/modal';
import { Switch } from '@cpt/switch';
import { isTouchUi } from '@cpt/touch-ui';

import type { EntrySummary, Group } from '@app-types/api';
import type { Component } from 'solid-js';

/** Read once: a phone doesn't change interface. */
const TOUCH_UI = isTouchUi();

export interface AddAccountsProps {
  /** The group to fill; null keeps the dialog closed. */
  group: Group | null;
  entries: readonly EntrySummary[];
  onClose: () => void;
  /**
   * Close the dialog only once the list shows the move: the first accounts of
   * an empty group remount its heading, whose button is to get focus back.
   */
  onMoved: (entryIds: readonly string[]) => void;
  /** Where to return focus once the dialog closes, if the group's heading is gone. */
  fallbackFocusEl?: () => HTMLElement | null;
}

/** The DOM id for a group heading's Add accounts button, to which the dialog returns focus on close. */
export function addAccountsId(groupId: string): string {
  return `add-accounts-${encodeURIComponent(groupId)}`;
}

/** Puts several accounts in a group at once. It cannot be closed while it does. */
export const AddAccounts: Component<AddAccountsProps> = (props) => {
  // Busy stays on while the dialog slides away after adding, so it can't add twice.
  const opening = createDialogOpening(() => props.group);
  const headingButton = () => {
    const group = opening()?.subject;
    return group === undefined ? null : document.getElementById(addAccountsId(group.id));
  };

  return (
    <Modal
      open={props.group !== null}
      title={`Add accounts to ${opening()?.subject.name ?? 'group'}`}
      onClose={() => {
        if (!opening()?.busy()) props.onClose();
      }}
      finalFocusEl={() => headingButton() ?? props.fallbackFocusEl?.() ?? null}
    >
      <Show when={opening()} keyed>
        {({ subject, busy, setBusy }) => (
          <Checklist
            group={subject}
            entries={props.entries}
            busy={busy()}
            onBusyChange={setBusy}
            onMoved={(entryIds) => props.onMoved(entryIds)}
          />
        )}
      </Show>
    </Modal>
  );
};

interface ChecklistProps {
  group: Group;
  entries: readonly EntrySummary[];
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onMoved: (entryIds: readonly string[]) => void;
}

/**
 * The dialog's content. It mounts with each opening, so nothing starts ticked,
 * and only the accounts without a group are listed until asked for the others.
 */
const Checklist: Component<ChecklistProps> = (props) => {
  const [ticked, setTicked] = createSignal<readonly string[]>([]);
  const [includeGrouped, setIncludeGrouped] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // Kept once busy: the move changes the list, and what was added would vanish
  // from it while the dialog slides away.
  const others = createMemo<EntrySummary[]>(
    (previous) =>
      props.busy
        ? previous
        : props.entries.filter((entry) => entry.groupId !== props.group.id).sort(compareEntries),
    [],
  );

  const someGrouped = () => others().some((entry) => entry.groupId !== null);
  const shown = createMemo(() =>
    includeGrouped() ? others() : others().filter((entry) => entry.groupId === null),
  );

  // Only what the list still shows: an account may leave it while the dialog is open.
  const selected = createMemo(() =>
    shown()
      .map((entry) => entry.id)
      .filter((id) => ticked().includes(id)),
  );

  function toggle(id: string, on: boolean) {
    setTicked((ids) => (on ? [...ids, id] : ids.filter((other) => other !== id)));
  }

  async function add() {
    if (props.busy) return;
    props.onBusyChange(true);
    setError(null);
    const entryIds = selected();
    try {
      await moveEntries(entryIds, props.group.id);
      props.onMoved(entryIds);
    } catch (err) {
      props.onBusyChange(false);
      setError(errorMessage(err));
    }
  }

  return (
    <div class={'space-y-4'}>
      <Show
        when={others().length > 0}
        fallback={<p class={'text-sm'}>{'Every account is already in this group.'}</p>}
      >
        <Show when={someGrouped()}>
          <button
            type={'button'}
            role={'switch'}
            aria-checked={includeGrouped()}
            disabled={props.busy}
            class={`text-sm px-2 text-left rounded-md flex gap-3 w-full items-center hover:bg-bg-hover ${
              TOUCH_UI ? 'min-h-12' : 'min-h-9'
            }`}
            onClick={() => setIncludeGrouped((on) => !on)}
          >
            <span class={'flex-1'}>{'Include accounts in other groups'}</span>
            <Switch on={includeGrouped()} />
          </button>
        </Show>
        <Show
          when={shown().length > 0}
          fallback={<p class={'text-sm px-2'}>{'Every account is already in a group.'}</p>}
        >
          <ul class={'max-h-[50vh] overflow-y-auto'}>
            <For each={shown()}>
              {(entry) => (
                <li>
                  <label
                    class={`text-sm px-2 rounded-md flex gap-3 items-center hover:bg-bg-hover ${
                      TOUCH_UI ? 'min-h-12' : 'min-h-9'
                    }`}
                  >
                    <input
                      type={'checkbox'}
                      class={'accent-primary shrink-0 size-4'}
                      checked={ticked().includes(entry.id)}
                      onChange={(event) => toggle(entry.id, event.currentTarget.checked)}
                    />
                    <span class={'truncate'}>{entryLabel(entry)}</span>
                  </label>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={error()}>
          {(message) => (
            <p class={'error'} role={'alert'}>
              {message()}
            </p>
          )}
        </Show>
        <div class={'flex justify-end'}>
          <button
            type={'button'}
            class={'btn-primary'}
            disabled={props.busy || selected().length === 0}
            onClick={() => void add()}
          >
            {selected().length === 0
              ? 'Add accounts'
              : `Add ${countLabel(selected().length, 'account', 'accounts')}`}
          </button>
        </div>
      </Show>
    </div>
  );
};
