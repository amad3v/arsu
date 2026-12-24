import { createEffect, createSignal, createUniqueId, For, onMount, Show } from 'solid-js';

import { createGroup, renameGroup } from '@api';
import { errorMessage } from '@api/lib';
import { countLabel } from '@cpt/format';
import { Modal } from '@cpt/modal';
import { useSettings } from '@cpt/settings';
import { isTouchUi } from '@cpt/touch-ui';

import { DeleteGroup } from './delete-group';

import type { EntrySummary, Group } from '@app-types/api';
import type { Component } from 'solid-js';

export interface GroupsDialogProps {
  open: boolean;
  groups: readonly Group[];
  entries: readonly EntrySummary[];
  onClose: () => void;
  /** The groups, or the accounts in them, changed: refresh the list. */
  onChanged: () => void;
  finalFocusEl?: () => HTMLElement | null;
}

/** Read once: a phone doesn't change interface. */
const TOUCH_UI = isTouchUi();

/** The one place to create, rename and delete groups. */
export const GroupsDialog: Component<GroupsDialogProps> = (props) => {
  const settings = useSettings();
  const [deleting, setDeleting] = createSignal<Group | null>(null);
  const accountsIn = (id: string) => props.entries.filter((entry) => entry.groupId === id).length;
  // The group whose Rename button takes focus once its row shows it. A rename
  // can change the id, and then that row only exists after the refresh.
  const [refocus, setRefocus] = createSignal<string | null>(null);
  // A request left, or made, while the dialog is closed is dropped, not kept
  // for its next opening.
  createEffect(() => {
    if (!props.open && refocus() !== null) setRefocus(null);
  });
  let newName: HTMLInputElement | undefined;
  // The group is gone. Not reactive: read only once the delete dialog has closed.
  let deleted = false;

  async function create(name: string) {
    await createGroup(name);
    props.onChanged();
  }

  return (
    <>
      <Modal
        open={props.open}
        title={'Groups'}
        description={'Sort your accounts under headings.'}
        onClose={() => props.onClose()}
        finalFocusEl={props.finalFocusEl}
        page
      >
        <div class={'space-y-5'}>
          <NameForm
            ref={(element) => {
              newName = element;
            }}
            label={'New group'}
            submitLabel={'Add'}
            onSubmit={create}
          />

          <Show when={props.groups.length > 0}>
            <ul
              aria-label={'Groups'}
              class={'border border-border rounded-xl bg-bg-card divide-border divide-y'}
            >
              <For each={props.groups}>
                {(group) => (
                  <GroupRow
                    group={group}
                    accounts={accountsIn(group.id)}
                    onChanged={() => props.onChanged()}
                    refocus={refocus() === group.id}
                    onRefocus={setRefocus}
                    onDelete={() => {
                      deleted = false;
                      setDeleting(group);
                    }}
                  />
                )}
              </For>
            </ul>
          </Show>

          <label class={'text-sm flex gap-2 min-h-8 items-center'}>
            <input
              type={'checkbox'}
              class={'accent-primary size-4'}
              checked={settings.values.oneGroupOpen}
              onChange={(event) =>
                void settings.update({ oneGroupOpen: event.currentTarget.checked })
              }
            />
            {'Open one group at a time'}
          </label>
        </div>
      </Modal>

      <DeleteGroup
        group={deleting()}
        accounts={accountsIn(deleting()?.id ?? '')}
        onClose={() => setDeleting(null)}
        // A deleted group takes its buttons with it, so focus goes to the field
        // above the list; not on a phone, where that would raise the keyboard.
        finalFocusEl={() => (deleted && !TOUCH_UI ? (newName ?? null) : null)}
        onDeleted={() => {
          deleted = true;
          setDeleting(null);
          props.onChanged();
        }}
        onMissing={() => {
          deleted = true;
          props.onChanged();
        }}
      />
    </>
  );
};

interface GroupRowProps {
  group: Group;
  accounts: number;
  onChanged: () => void;
  onDelete: () => void;
  /** Whether this row's Rename button is to take focus. */
  refocus: boolean;
  /** Asks for the Rename button of a group's row to take focus; null once it has. */
  onRefocus: (id: string | null) => void;
}

const GroupRow: Component<GroupRowProps> = (props) => {
  const [renaming, setRenaming] = createSignal(false);
  let renameButton: HTMLButtonElement | undefined;

  createEffect(() => {
    if (!props.refocus || renaming()) return;
    // A new row's button isn't in the document yet.
    queueMicrotask(() => {
      renameButton?.focus();
      props.onRefocus(null);
    });
  });

  /** Puts the name back in place of the form, and focus on the button that opened it. */
  function closeForm(id: string) {
    setRenaming(false);
    props.onRefocus(id);
  }

  async function rename(name: string) {
    closeForm(await renameGroup(props.group.id, name));
    props.onChanged();
  }

  return (
    <li class={'px-3 py-2'}>
      <Show
        when={renaming()}
        fallback={
          <div class={'flex gap-1 items-center'}>
            <span class={'flex-1 min-w-0 truncate'}>{props.group.name}</span>
            <span class={'subtle px-2 shrink-0'}>
              {countLabel(props.accounts, 'account', 'accounts')}
            </span>
            <button
              ref={(element) => {
                renameButton = element;
              }}
              type={'button'}
              class={'btn-ghost size-10'}
              aria-label={`Rename ${props.group.name}`}
              onClick={() => setRenaming(true)}
            >
              <i class={'i-ph-pencil-simple size-5'} aria-hidden={'true'} />
            </button>
            <button
              type={'button'}
              class={'btn-ghost text-error-text size-10'}
              aria-label={`Delete ${props.group.name}`}
              onClick={() => props.onDelete()}
            >
              <i class={'i-ph-trash size-5'} aria-hidden={'true'} />
            </button>
          </div>
        }
      >
        <NameForm
          label={`New name for ${props.group.name}`}
          submitLabel={'Save'}
          initial={props.group.name}
          onCancel={() => closeForm(props.group.id)}
          onSubmit={rename}
          focusOnOpen
        />
      </Show>
    </li>
  );
};

interface NameFormProps {
  label: string;
  submitLabel: string;
  initial?: string;
  onSubmit: (name: string) => Promise<void>;
  onCancel?: () => void;
  ref?: (element: HTMLInputElement) => void;
  /** Focus the field, its name selected, when the form appears. */
  focusOnOpen?: boolean;
}

/** A group's name. The backend has the rules; its refusal is shown under the field. */
const NameForm: Component<NameFormProps> = (props) => {
  const id = createUniqueId();
  // The starting value only.
  const [name, setName] = createSignal(props.initial ?? '');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  let input: HTMLInputElement | undefined;

  onMount(() => {
    if (props.focusOnOpen !== true) return;
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy()) return;
    setBusy(true);
    setError(null);
    try {
      await props.onSubmit(name());
      setName('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)}>
      <label class={'label'} for={id}>
        {props.label}
      </label>
      <div class={'flex gap-2'}>
        <input
          ref={(element) => {
            input = element;
            props.ref?.(element);
          }}
          id={id}
          type={'text'}
          class={'input flex-1 min-w-0'}
          autocomplete={'off'}
          value={name()}
          aria-invalid={error() !== null}
          aria-describedby={error() === null ? undefined : `${id}-error`}
          onInput={(event) => setName(event.currentTarget.value)}
        />
        <Show when={props.onCancel}>
          {(cancel) => (
            <button type={'button'} class={'btn'} disabled={busy()} onClick={() => cancel()()}>
              {'Cancel'}
            </button>
          )}
        </Show>
        <button type={'submit'} class={'btn-primary'} disabled={busy() || name().trim() === ''}>
          {props.submitLabel}
        </button>
      </div>
      <Show when={error()}>
        {(message) => (
          <p id={`${id}-error`} class={'text-sm text-error-text mt-1'} role={'alert'}>
            {message()}
          </p>
        )}
      </Show>
    </form>
  );
};
