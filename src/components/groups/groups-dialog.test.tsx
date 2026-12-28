import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubPrefersDark } from '@cpt/testing/color-scheme';
import { holdExitAnimations } from '@cpt/testing/exit-animation';
import { appError, deferred, mockCommands } from '@cpt/testing/ipc';
import { dims } from '@cpt/testing/layers';

import { GroupsDialog } from '.';

import type { EntrySummary, Group } from '@app-types/api';
import type { CommandHandler } from '@cpt/testing/ipc';

const groups: Group[] = [
  { id: 'work', name: 'Work', folded: false },
  { id: 'empty', name: 'Empty', folded: false },
];
const alice: EntrySummary = {
  id: 'a',
  issuer: null,
  accountLabel: 'alice',
  otpType: 'totp',
  digits: 6,
  period: 30,
  groupId: 'work',
};

function renderDialog(
  handlers: Partial<Record<string, CommandHandler>> = {},
  entries: EntrySummary[] = [alice],
) {
  const calls = mockCommands({
    get_settings: () => ({
      theme: 'system',
      autoLockMinutes: 5,
      clipboardClearSeconds: 20,
      oneGroupOpen: false,
    }),
    ...handlers,
  });
  const onChanged = vi.fn();
  const onClose = vi.fn();
  render(() => (
    <GroupsDialog open groups={groups} entries={entries} onClose={onClose} onChanged={onChanged} />
  ));
  const called = (cmd: string) => calls.filter((call) => call.cmd === cmd).map((c) => c.args);
  return { called, onChanged, onClose };
}

/** Ark hides what is under a dialog, and registers its Escape, a frame after it opens. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

let release: (() => void) | undefined;

beforeEach(() => {
  stubPrefersDark(false);
});

afterEach(() => release?.());

describe('GroupsDialog', () => {
  it('creates a group, and shows why the backend refused one', async () => {
    const { called, onChanged } = renderDialog({
      create_group: (args) => {
        if (args !== undefined && 'name' in args && args.name === 'work')
          throw appError('GroupAlreadyExists', 'there is already a group with this name');
        return 'home';
      },
    });
    const field = await screen.findByLabelText('New group');

    fireEvent.input(field, { target: { value: 'work' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/already a group/i);
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.input(field, { target: { value: 'Home' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(called('create_group')).toEqual([{ name: 'work' }, { name: 'Home' }]);
  });

  it('renames a group', async () => {
    const { called } = renderDialog({ rename_group: () => 'job' });

    fireEvent.click(await screen.findByRole('button', { name: 'Rename Work' }));
    fireEvent.input(screen.getByLabelText('New name for Work'), { target: { value: 'Job' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(called('rename_group')).toEqual([{ groupId: 'work', name: 'Job' }]));
  });

  it('deletes only the group unless told otherwise', async () => {
    const { called } = renderDialog({ delete_group: () => null });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    expect(dialog.textContent).toContain(
      'Only the group is deleted. Its account stays in your list.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));

    await waitFor(() => expect(called('delete_group')).toEqual([{ groupId: 'work' }]));
  });

  it('asks for the password to delete the accounts too', async () => {
    const { called } = renderDialog({ delete_group_and_entries: () => null });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Also delete the account/ }));
    expect(dialog.textContent).toContain(
      "The group and the account in it will be deleted. You won't be able to generate that account's codes in this app any more, and this can't be undone.",
    );
    fireEvent.input(within(dialog).getByLabelText('Master password', { selector: 'input' }), {
      target: { value: 'pw' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group and account' }));

    await waitFor(() =>
      expect(called('delete_group_and_entries')).toEqual([
        { groupId: 'work', masterPassword: 'pw' },
      ]),
    );
    expect(called('delete_group')).toEqual([]);
  });

  it('says how many accounts the group has, and what becomes of them', async () => {
    renderDialog({}, [alice, { ...alice, id: 'b', accountLabel: 'bob' }]);

    expect(await screen.findByText('2 accounts')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    expect(dialog.textContent).toContain(
      'Only the group is deleted. Its 2 accounts stay in your list.',
    );

    fireEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Also delete the 2 accounts in this group' }),
    );
    expect(dialog.textContent).toContain(
      "The group and its 2 accounts will be deleted. You won't be able to generate their codes in this app any more, and this can't be undone.",
    );
    expect(within(dialog).getByRole('button', { name: 'Delete group and accounts' })).toBeTruthy();
  });

  it('unticks the box when the delete dialog is reopened before it has slid away', async () => {
    release = holdExitAnimations();
    renderDialog();
    const remove = await screen.findByRole('button', { name: 'Delete Work' });
    fireEvent.click(remove);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Also delete the account/ }));
    await settle();
    const dialog = screen.getByRole('dialog', { name: 'Delete Work?', hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close', hidden: true }));
    await settle();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Work', hidden: true }));
    await settle();

    const box = screen.getByRole<HTMLInputElement>('checkbox', {
      name: /Also delete the account/,
      hidden: true,
    });
    expect(box.checked).toBe(false);
  });

  it('offers no checkbox for an empty group', async () => {
    renderDialog();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Empty' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Empty?' });
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });

  it("can't submit a blank name", async () => {
    renderDialog();
    const add = await screen.findByRole<HTMLButtonElement>('button', { name: 'Add' });
    fireEvent.input(screen.getByLabelText('New group'), { target: { value: '   ' } });
    expect(add.disabled).toBe(true);
  });

  it('refreshes the list once a group is deleted', async () => {
    const { onChanged } = renderDialog({ delete_group: () => null });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  });

  it('keeps the box and the dialog as they are while the password is checked', async () => {
    const pending = deferred<null>();
    renderDialog({ delete_group_and_entries: () => pending.promise });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    const box = within(dialog).getByRole<HTMLInputElement>('checkbox');
    fireEvent.click(box);
    fireEvent.input(within(dialog).getByLabelText('Master password', { selector: 'input' }), {
      target: { value: 'pw' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group and account' }));

    await waitFor(() => expect(box.disabled).toBe(true));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Delete Work?' })).toBeTruthy();

    pending.resolve(null);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete Work?' })).toBeNull());
  });

  it('closes only the delete dialog on Escape, and keeps focus in the one under it', async () => {
    const { onClose } = renderDialog();
    const groupsDialog = await screen.findByRole('dialog', { name: 'Groups' });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    await settle();
    expect(dims(dialog, groupsDialog)).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await settle();

    expect(screen.queryByRole('dialog', { name: 'Delete Work?' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Groups' })).toBe(groupsDialog);
    expect(groupsDialog.contains(document.activeElement)).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('moves focus to the new group field once a group is deleted', async () => {
    renderDialog({ delete_group: () => null });
    const field = await screen.findByLabelText('New group');
    await settle();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    await settle();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));

    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('says only why, over a refreshed list, when the group to delete with its accounts is gone', async () => {
    mockCommands({
      delete_group_and_entries: () => {
        throw appError('GroupNotFound', 'that group no longer exists');
      },
    });
    const [list, setList] = createSignal({ groups, entries: [alice] });
    render(() => (
      <GroupsDialog
        open
        groups={list().groups}
        entries={list().entries}
        onClose={vi.fn()}
        // The group was deleted elsewhere, which ungrouped its account.
        onChanged={() =>
          setList({
            groups: groups.filter((group) => group.id !== 'work'),
            entries: [{ ...alice, groupId: null }],
          })
        }
      />
    ));

    await screen.findByRole('dialog', { name: 'Groups' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    await settle();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.input(within(dialog).getByLabelText('Master password', { selector: 'input' }), {
      target: { value: 'pw' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group and account' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'that group no longer exists',
    );
    expect(screen.queryByRole('button', { name: 'Delete Work', hidden: true })).toBeNull();
    expect(within(dialog).getByText('No account was deleted.')).toBeTruthy();
    expect(within(dialog).queryByText('The group is empty.')).toBeNull();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).queryByLabelText('Master password', { selector: 'input' })).toBeNull();

    const close = within(dialog).getByText('Close', { selector: 'button' });
    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete Work?' })).toBeNull());
    // The button that opened it is gone.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('New group')));
  });

  it('takes a group already gone as deleted when only the group is deleted', async () => {
    const { onChanged } = renderDialog({
      delete_group: () => {
        throw appError('GroupNotFound');
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Work?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  });
});

describe('GroupsDialog, renaming', () => {
  it("can't be cancelled while the name is saved", async () => {
    const saved = deferred<string>();
    renderDialog({ rename_group: () => saved.promise });
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Work' }));
    const cancel = screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' });
    expect(cancel.disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(cancel.disabled).toBe(true));

    saved.resolve('work');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull());
  });

  it.each(['before', 'after'])(
    'leaves focus alone in a dialog closed %s the rename ended, then reopened',
    async (closed) => {
      const saved = deferred<string>();
      mockCommands({ rename_group: () => saved.promise });
      const [open, setOpen] = createSignal(true);
      const [list, setList] = createSignal<Group[]>([{ id: 'work', name: 'Work', folded: false }]);
      const onChanged = vi.fn();
      render(() => (
        <GroupsDialog
          open={open()}
          groups={list()}
          entries={[]}
          onClose={vi.fn()}
          onChanged={onChanged}
        />
      ));
      fireEvent.click(await screen.findByRole('button', { name: 'Rename Work' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      const close = async () => {
        setOpen(false);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      };
      if (closed === 'before') await close();
      saved.resolve('job');
      await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
      if (closed === 'after') await close();
      // The refreshed list arrives only now.
      setList([{ id: 'job', name: 'Job', folded: false }]);
      setOpen(true);

      const button = await screen.findByRole('button', { name: 'Rename Job' });
      await settle();
      expect(document.activeElement).not.toBe(button);
    },
  );

  /** The dialog over a list that a change refreshes, reconciled by id as the dashboards' is. */
  async function renderRefreshing(renamed: Group) {
    mockCommands({
      get_settings: () => ({
        theme: 'system',
        autoLockMinutes: 5,
        clipboardClearSeconds: 20,
        oneGroupOpen: false,
      }),
      rename_group: () => renamed.id,
    });
    // The dashboards keep groups by name.
    const byName = (list: Group[]) => list.sort((a, b) => a.name.localeCompare(b.name));
    const [list, setList] = createStore({ groups: byName(groups.map((group) => ({ ...group }))) });
    const refresh = async () => {
      await settle();
      setList(
        'groups',
        reconcile(byName([{ id: 'empty', name: 'Empty', folded: false }, { ...renamed }]), {
          key: 'id',
        }),
      );
    };
    render(() => (
      <GroupsDialog
        open
        groups={list.groups}
        entries={[]}
        onClose={vi.fn()}
        onChanged={() => void refresh()}
      />
    ));
    await screen.findByRole('dialog', { name: 'Groups' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Work' }));
  }

  const focused = (name: string) =>
    waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name })));

  it('focuses the name, selected', async () => {
    await renderRefreshing({ id: 'work', name: 'Work', folded: false });
    const field = screen.getByLabelText<HTMLInputElement>('New name for Work');

    await waitFor(() => expect(document.activeElement).toBe(field));
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4]);
  });

  it('returns focus to the Rename button on Cancel', async () => {
    await renderRefreshing({ id: 'work', name: 'Work', folded: false });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await focused('Rename Work');
  });

  it.each([
    ['with a new id', { id: 'job', name: 'Job', folded: false }],
    ['with only the case changed', { id: 'work', name: 'WORK', folded: false }],
  ])('returns focus to the Rename button after a save %s', async (_, renamed) => {
    await renderRefreshing(renamed);
    fireEvent.input(screen.getByLabelText('New name for Work'), {
      target: { value: renamed.name },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await screen.findByRole('button', { name: `Rename ${renamed.name}` });
    await settle();
    await focused(`Rename ${renamed.name}`);
  });
});
