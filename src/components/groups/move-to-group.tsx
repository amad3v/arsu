import { createSignal, For, Show, untrack } from 'solid-js';

import { moveEntries } from '@api';
import { errorMessage } from '@api/lib';
import { createDialogOpening } from '@cpt/dialog-subject';
import { entryLabel } from '@cpt/entry-label';
import { Modal } from '@cpt/modal';
import { SheetAction } from '@cpt/sheet';

import type { EntrySummary, Group } from '@app-types/api';
import type { Component } from 'solid-js';

export interface MoveToGroupProps {
  /** The account to move; null keeps the dialog closed. */
  entry: EntrySummary | null;
  groups: readonly Group[];
  onClose: () => void;
  onMoved: () => void;
  /** Opens the Groups screen, the only place that creates groups. */
  onManage: () => void;
  finalFocusEl?: () => HTMLElement | null;
  /** Called once the dialog has closed and its exit animation has played. */
  onExitComplete?: () => void;
}

/** Picks the group an account goes to, among those it isn't in. It cannot be closed while it moves. */
export const MoveToGroup: Component<MoveToGroupProps> = (props) => {
  // Busy stays on while the dialog slides away after a move, so it can't move twice.
  const opening = createDialogOpening(() => props.entry);
  const title = () => {
    const entry = opening()?.subject;
    return entry === undefined ? 'Move to group' : `Move ${entryLabel(entry)} to a group`;
  };

  return (
    <Modal
      open={props.entry !== null}
      title={title()}
      onClose={() => {
        if (!opening()?.busy()) props.onClose();
      }}
      finalFocusEl={props.finalFocusEl}
      onExitComplete={() => props.onExitComplete?.()}
    >
      <Show when={opening()} keyed>
        {({ subject, busy, setBusy }) => (
          <Choices
            entry={subject}
            groups={props.groups}
            busy={busy()}
            onBusyChange={setBusy}
            onMoved={() => props.onMoved()}
            onManage={() => props.onManage()}
          />
        )}
      </Show>
    </Modal>
  );
};

interface ChoicesProps {
  entry: EntrySummary;
  groups: readonly Group[];
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onMoved: () => void;
  onManage: () => void;
}

/** The dialog's content. It mounts with each opening, so no error outlives it. */
const Choices: Component<ChoicesProps> = (props) => {
  const [error, setError] = createSignal<string | null>(null);
  // As the dialog opened: a move changes the entry, a store object, and the
  // choices would change with it while the dialog slides away.
  const current = untrack(() => props.entry.groupId);
  const others = () => props.groups.filter((group) => group.id !== current);

  async function move(groupId: string) {
    if (props.busy) return;
    props.onBusyChange(true);
    setError(null);
    try {
      await moveEntries([props.entry.id], groupId);
      props.onMoved();
    } catch (err) {
      props.onBusyChange(false);
      setError(errorMessage(err));
    }
  }

  return (
    <Show
      when={others().length > 0}
      fallback={
        <div class={'space-y-4'}>
          <p class={'text-sm'}>
            {props.groups.length > 0 ? 'You have no other groups.' : 'You have no groups yet.'}
          </p>
          <button type={'button'} class={'btn-primary w-full'} onClick={() => props.onManage()}>
            {'Create a group'}
          </button>
        </div>
      }
    >
      <Show when={error()}>
        {(message) => (
          <p class={'error mb-3'} role={'alert'}>
            {message()}
          </p>
        )}
      </Show>
      {/* The rows bring their own side padding, as in a sheet of their own. */}
      <div class={'-mx-5'}>
        <For each={others()}>
          {(group) => (
            <SheetAction
              icon={'i-ph-folder-simple'}
              label={group.name}
              onSelect={() => void move(group.id)}
            />
          )}
        </For>
      </div>
    </Show>
  );
};
