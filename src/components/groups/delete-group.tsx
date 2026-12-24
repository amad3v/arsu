import { createSignal, Show } from 'solid-js';

import { deleteGroup, deleteGroupAndEntries, deleteGroupAndEntriesWithBiometric } from '@api';
import { errorMessage, isAppError } from '@api/lib';
import { ConfirmOwner } from '@cpt/confirm-owner';
import { createDialogOpening, createDialogSubject } from '@cpt/dialog-subject';
import { countLabel } from '@cpt/format';
import { Modal } from '@cpt/modal';

import type { Group } from '@app-types/api';
import type { Component } from 'solid-js';

export interface DeleteGroupProps {
  /** The group to delete; null keeps the dialog closed. */
  group: Group | null;
  /** How many accounts are in it. */
  accounts: number;
  onClose: () => void;
  /** The group is gone: deleted now, or already deleted elsewhere. */
  onDeleted: () => void;
  /** The group was already gone, so its accounts were not deleted: refresh the list. */
  onMissing: () => void;
  /** Where to return focus once the dialog closes; by default, where it was. */
  finalFocusEl?: () => HTMLElement | null;
}

/**
 * Asks before deleting a group. Its accounts stay in the list, unless the user
 * ticks the box to delete them too, which can't be undone and so asks for the
 * password or biometrics.
 */
export const DeleteGroup: Component<DeleteGroupProps> = (props) => {
  const opening = createDialogOpening(() => props.group);
  // Kept like the group: deleting it empties the count while the dialog is
  // still sliding away.
  const accounts = createDialogSubject(() => (props.group === null ? null : props.accounts));

  return (
    <Modal
      open={props.group !== null}
      title={`Delete ${opening()?.subject.name ?? 'group'}?`}
      onClose={() => {
        if (!opening()?.busy()) props.onClose();
      }}
      finalFocusEl={props.finalFocusEl}
    >
      <Show when={opening()} keyed>
        {({ subject, busy, setBusy }) => (
          <Confirmation
            group={subject}
            accounts={accounts() ?? 0}
            busy={busy()}
            onBusyChange={setBusy}
            onCancel={() => props.onClose()}
            onDeleted={() => props.onDeleted()}
            onMissing={() => props.onMissing()}
          />
        )}
      </Show>
    </Modal>
  );
};

interface ConfirmationProps {
  group: Group;
  accounts: number;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onCancel: () => void;
  onDeleted: () => void;
  onMissing: () => void;
}

/** The dialog's content. It mounts with each opening, so the box starts unticked. */
const Confirmation: Component<ConfirmationProps> = (props) => {
  const [withAccounts, setWithAccounts] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // Why its accounts could not be deleted with it: the group is already gone.
  const [missing, setMissing] = createSignal<string | null>(null);
  const noun = () => (props.accounts === 1 ? 'account' : 'accounts');

  async function deleteOnlyGroup() {
    if (props.busy) return;
    props.onBusyChange(true);
    setError(null);
    try {
      await deleteGroup(props.group.id);
      props.onDeleted();
    } catch (err) {
      // Deleted meanwhile, by a sync: what the user wanted. Only so here:
      // with its accounts, which may still exist, the refusal is shown.
      if (isAppError(err, 'GroupNotFound')) props.onDeleted();
      else setError(errorMessage(err));
    } finally {
      props.onBusyChange(false);
    }
  }

  async function deleteWithPassword(password: string) {
    await deleteGroupAndEntries(props.group.id, password);
    props.onDeleted();
  }

  async function deleteWithBiometric() {
    await deleteGroupAndEntriesWithBiometric(props.group.id);
    props.onDeleted();
  }

  const outcome = () => {
    const accounts = countLabel(props.accounts, 'account', 'accounts');
    if (!withAccounts()) {
      return `Only the group is deleted. Its ${props.accounts === 1 ? 'account stays' : `${accounts} stay`} in your list.`;
    }
    const [them, their] =
      props.accounts === 1 ? ['the account in it', "that account's"] : [`its ${accounts}`, 'their'];
    return `The group and ${them} will be deleted. You won't be able to generate ${their} codes in this app any more, and this can't be undone.`;
  };

  return (
    <Show
      when={missing() === null}
      fallback={
        <div class={'space-y-4'}>
          <p class={'error'} role={'alert'}>
            {missing()}
          </p>
          <p class={'text-sm'}>{'No account was deleted.'}</p>
          <div class={'flex justify-end'}>
            <button
              // The form that had focus is gone.
              ref={(element) => queueMicrotask(() => element.focus())}
              type={'button'}
              class={'btn'}
              onClick={() => props.onCancel()}
            >
              {'Close'}
            </button>
          </div>
        </div>
      }
    >
      <div class={'space-y-4'}>
        <Show when={props.accounts > 0} fallback={<p class={'text-sm'}>{'The group is empty.'}</p>}>
          <p class={'text-sm'} role={'status'}>
            {outcome()}
          </p>
          <label class={'text-sm flex gap-2 min-h-8 items-center'}>
            <input
              type={'checkbox'}
              class={'accent-danger size-4'}
              checked={withAccounts()}
              disabled={props.busy}
              onChange={(event) => setWithAccounts(event.currentTarget.checked)}
            />
            {props.accounts === 1
              ? 'Also delete the account in this group'
              : `Also delete the ${props.accounts} accounts in this group`}
          </label>
        </Show>

        <Show
          when={withAccounts()}
          fallback={
            <>
              <Show when={error()}>
                {(message) => (
                  <p class={'error'} role={'alert'}>
                    {message()}
                  </p>
                )}
              </Show>
              <div class={'flex flex-wrap gap-2 justify-end'}>
                <button
                  type={'button'}
                  class={'btn'}
                  disabled={props.busy}
                  onClick={() => props.onCancel()}
                >
                  {'Cancel'}
                </button>
                <button
                  type={'button'}
                  class={'btn-danger'}
                  disabled={props.busy}
                  onClick={() => void deleteOnlyGroup()}
                >
                  {props.busy ? 'Deleting…' : 'Delete group'}
                </button>
              </div>
            </>
          }
        >
          <ConfirmOwner
            danger
            label={`Delete group and ${noun()}`}
            passwordDescription={'Needed to delete accounts with their group.'}
            onBusyChange={props.onBusyChange}
            onPassword={deleteWithPassword}
            onBiometric={deleteWithBiometric}
            onError={(err) => {
              if (!isAppError(err, 'GroupNotFound')) return false;
              setMissing(errorMessage(err));
              props.onMissing();
              return true;
            }}
          />
        </Show>
      </div>
    </Show>
  );
};
