import { createResource, createSignal, For, Match, Show, Switch } from 'solid-js';

import { findDuplicates, removeDuplicates } from '@api';
import { errorMessage, isAppError } from '@api/lib';
import { createDialogOpening } from '@cpt/dialog-subject';
import { entryLabel } from '@cpt/entry-label';
import { countLabel } from '@cpt/format';
import { Modal } from '@cpt/modal';
import { toaster } from '@cpt/toaster';

import type { EntrySummary, Group } from '@app-types/api';
import type { Component } from 'solid-js';

export interface FindDuplicatesProps {
  open: boolean;
  groups: readonly Group[];
  onClose: () => void;
  /** These copies are gone: close the dialog and refresh the list. */
  onRemoved: (entryIds: readonly string[]) => void;
  finalFocusEl?: () => HTMLElement | null;
}

/**
 * Lists the accounts that give the same codes, and removes the extra copies
 * once the user has reviewed them. It cannot be closed while it does.
 */
export const FindDuplicates: Component<FindDuplicatesProps> = (props) => {
  const opening = createDialogOpening(() => (props.open ? true : null));

  return (
    <Modal
      open={props.open}
      title={'Find duplicates'}
      description={'Accounts that give the same codes, even under different names.'}
      onClose={() => {
        if (opening()?.busy() !== true) props.onClose();
      }}
      finalFocusEl={props.finalFocusEl}
    >
      <Show when={opening()} keyed>
        {({ busy, setBusy }) => (
          <Review
            groups={props.groups}
            busy={busy()}
            onBusyChange={setBusy}
            onClose={() => props.onClose()}
            onRemoved={(entryIds) => props.onRemoved(entryIds)}
          />
        )}
      </Show>
    </Modal>
  );
};

interface ReviewProps {
  groups: readonly Group[];
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onRemoved: (entryIds: readonly string[]) => void;
}

/** The dialog's content. It mounts, and looks for duplicates, with each opening. */
const Review: Component<ReviewProps> = (props) => {
  const [sets, { refetch }] = createResource(findDuplicates);
  // The sets to leave alone, by the id of the copy that stays.
  const [skipped, setSkipped] = createSignal<readonly string[]>([]);
  const [error, setError] = createSignal<string | null>(null);

  // Reading a failed resource throws.
  const found = () => (sets.error === undefined ? (sets() ?? []) : []);
  const removable = () =>
    found().flatMap(([kept, ...copies]) =>
      skipped().includes(kept.id) ? [] : copies.map((copy) => copy.id),
    );

  /** The account's name, with its group: copies can have the same name. */
  function describe(entry: EntrySummary): string {
    const group = props.groups.find(({ id }) => id === entry.groupId);
    return group === undefined ? entryLabel(entry) : `${entryLabel(entry)}, in ${group.name}`;
  }

  function toggle(keptId: string, on: boolean) {
    setSkipped((ids) => (on ? ids.filter((id) => id !== keptId) : [...ids, keptId]));
  }

  async function remove() {
    if (props.busy) return;
    const entryIds = removable();
    props.onBusyChange(true);
    setError(null);
    try {
      await removeDuplicates(entryIds);
    } catch (err) {
      setError(errorMessage(err));
      props.onBusyChange(false);
      if (isAppError(err, 'NotADuplicate')) void refetch();
      return;
    }
    toaster.create({
      type: 'success',
      title: `${countLabel(entryIds.length, 'duplicate', 'duplicates')} removed`,
    });
    // Busy stays on while the dialog slides away, so it can't remove twice.
    props.onRemoved(entryIds);
  }

  return (
    <div class={'space-y-4'}>
      <Switch>
        <Match when={sets.error !== undefined}>
          <p class={'error'} role={'alert'}>
            {errorMessage(sets.error)}
          </p>
        </Match>
        <Match when={sets.loading}>
          <p class={'appear-delayed subtle'}>{'Looking for duplicates…'}</p>
        </Match>
        <Match when={found().length === 0}>
          <p class={'text-sm'} role={'status'}>
            {'No duplicates: every account gives its own codes.'}
          </p>
        </Match>
        <Match when={found().length > 0}>
          <p class={'text-sm'}>
            {
              'The copy you added first stays, so that all your devices keep the same one. Untick an account to leave its copies alone.'
            }
          </p>
          <ul class={'max-h-[50vh] overflow-y-auto space-y-2'}>
            <For each={found()}>
              {([kept, ...copies]) => (
                <li>
                  <label
                    class={
                      'text-sm p-3 border border-border rounded-xl bg-bg-card flex gap-3 items-start'
                    }
                  >
                    <input
                      type={'checkbox'}
                      class={'mt-0.5 accent-primary shrink-0 size-4'}
                      checked={!skipped().includes(kept.id)}
                      disabled={props.busy}
                      onChange={(event) => toggle(kept.id, event.currentTarget.checked)}
                    />
                    <span class={'flex-1 min-w-0 break-words space-y-1'}>
                      <span class={'block'}>{`Keep ${describe(kept)}`}</span>
                      <For each={copies}>
                        {(copy) => <span class={'subtle block'}>{`Remove ${describe(copy)}`}</span>}
                      </For>
                    </span>
                  </label>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </Switch>

      <Show when={error()}>
        {(message) => (
          <p class={'error'} role={'alert'}>
            {message()}
          </p>
        )}
      </Show>

      <div class={'flex flex-wrap gap-2 justify-end'}>
        <button type={'button'} class={'btn'} disabled={props.busy} onClick={() => props.onClose()}>
          {found().length > 0 ? 'Cancel' : 'Close'}
        </button>
        <Show when={found().length > 0}>
          <button
            type={'button'}
            class={'btn-danger'}
            disabled={props.busy || sets.loading || removable().length === 0}
            onClick={() => void remove()}
          >
            {removable().length === 0
              ? 'Remove duplicates'
              : `Remove ${countLabel(removable().length, 'duplicate', 'duplicates')}`}
          </button>
        </Show>
      </div>
    </div>
  );
};
