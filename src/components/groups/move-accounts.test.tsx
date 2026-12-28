import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { holdExitAnimations } from '@cpt/testing/exit-animation';
import { appError, deferred, mockCommands } from '@cpt/testing/ipc';

import { AddAccounts, MoveToGroup } from '.';

import type { EntrySummary } from '@app-types/api';

const work = { id: 'work', name: 'Work', folded: false };
const home = { id: 'home', name: 'Home', folded: false };

function entry(id: string, groupId: string | null): EntrySummary {
  return {
    id,
    issuer: null,
    accountLabel: id,
    otpType: 'totp',
    digits: 6,
    period: 30,
    groupId,
  };
}

let release: (() => void) | undefined;
afterEach(() => release?.());

/** Long enough for Ark to have started closing a dialog, or opened it again. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('MoveToGroup', () => {
  it('moves the account to the chosen group, among those it is not in', async () => {
    const calls = mockCommands({ move_entries: () => null });
    const onMoved = vi.fn();
    render(() => (
      <MoveToGroup
        entry={entry('alice', 'work')}
        groups={[work, home]}
        onClose={vi.fn()}
        onMoved={onMoved}
        onManage={vi.fn()}
      />
    ));

    const choice = await screen.findByRole('button', { name: 'Home' });
    expect(screen.queryByText('Work')).toBeNull();
    fireEvent.click(choice);

    await waitFor(() => expect(onMoved).toHaveBeenCalledOnce());
    expect(calls).toEqual([
      { cmd: 'move_entries', args: { entryIds: ['alice'], groupId: 'home' } },
    ]);
  });

  it('keeps its choices as they were while it slides away after the move', async () => {
    const [target, setTarget] = createStore(entry('alice', 'work'));
    render(() => (
      <MoveToGroup
        entry={target}
        groups={[work, home]}
        onClose={vi.fn()}
        onMoved={vi.fn()}
        onManage={vi.fn()}
      />
    ));
    await screen.findByRole('button', { name: 'Home' });

    // The list was read again: the entry is a store object.
    setTarget('groupId', 'home');

    expect(screen.getByRole('button', { name: 'Home' })).toBeTruthy();
    expect(screen.queryByText('Work')).toBeNull();
  });

  it.each([
    ['You have no groups yet.', null, []],
    ['You have no other groups.', 'work', [work]],
  ])('sends the user to the Groups screen: %s', async (message, groupId, groups) => {
    const onManage = vi.fn();
    render(() => (
      <MoveToGroup
        entry={entry('alice', groupId)}
        groups={groups}
        onClose={vi.fn()}
        onMoved={vi.fn()}
        onManage={onManage}
      />
    ));

    expect(await screen.findByText(message)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create a group' }));
    expect(onManage).toHaveBeenCalledOnce();
  });

  it('moves once, and stays open while it does', async () => {
    const answer = deferred<null>();
    const calls = mockCommands({ move_entries: () => answer.promise });
    const onClose = vi.fn();
    const onMoved = vi.fn();
    render(() => (
      <MoveToGroup
        entry={entry('alice', null)}
        groups={[work, home]}
        onClose={onClose}
        onMoved={onMoved}
        onManage={vi.fn()}
      />
    ));

    fireEvent.click(await screen.findByRole('button', { name: 'Work' }));
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    answer.resolve(null);

    await waitFor(() => expect(onMoved).toHaveBeenCalledOnce());
    // Nor again while it slides away.
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(calls).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says why a move failed, lets it be tried again, and forgets the error', async () => {
    mockCommands({
      move_entries: () => {
        throw appError('GroupNotFound', 'no such group');
      },
    });
    const [target, setTarget] = createSignal<EntrySummary | null>(entry('alice', null));
    render(() => (
      <MoveToGroup
        entry={target()}
        groups={[work]}
        onClose={() => setTarget(null)}
        onMoved={vi.fn()}
        onManage={vi.fn()}
      />
    ));
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Work' }));
    expect((await screen.findByRole('alert')).textContent).toContain('no such group');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    setTarget(entry('alice', null));
    await screen.findByRole('button', { name: 'Work' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('works again when reopened before it has slid away', async () => {
    release = holdExitAnimations();
    const calls = mockCommands({ move_entries: () => null });
    const alice = entry('alice', null);
    const [target, setTarget] = createSignal<EntrySummary | null>(alice);
    const onClose = vi.fn(() => setTarget(null));
    render(() => (
      <MoveToGroup
        entry={target()}
        groups={[work, home]}
        onClose={onClose}
        onMoved={() => setTarget(null)}
        onManage={vi.fn()}
      />
    ));
    fireEvent.click(await screen.findByRole('button', { name: 'Work' }));
    await settle();
    const leaving = screen.getByRole('button', { name: 'Home', hidden: true });
    fireEvent.click(leaving);
    expect(calls).toHaveLength(1);

    setTarget(alice);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    await settle();

    setTarget(alice);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('lines its rows up with the dialog, and wraps a long group name', async () => {
    const long = { id: 'long', name: 'x'.repeat(50), folded: false };
    render(() => (
      <MoveToGroup
        entry={entry('alice', null)}
        groups={[long]}
        onClose={vi.fn()}
        onMoved={vi.fn()}
        onManage={vi.fn()}
      />
    ));

    const choice = await screen.findByRole('button', { name: long.name });
    expect(choice.parentElement?.classList.contains('-mx-5')).toBe(true);
    const name = screen.getByText(long.name);
    expect([...name.classList]).toEqual(expect.arrayContaining(['min-w-0', 'break-words']));
  });
});

describe('AddAccounts', () => {
  it('adds every ticked account at once, those of other groups only when asked', async () => {
    const calls = mockCommands({ move_entries: () => null });
    render(() => (
      <AddAccounts
        group={work}
        entries={[entry('alice', 'work'), entry('bob', null), entry('carol', 'home')]}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    ));

    fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }));
    const include = screen.getByRole('switch', { name: 'Include accounts in other groups' });
    expect(include.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('checkbox', { name: 'carol' })).toBeNull();

    fireEvent.click(include);
    expect(include.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('checkbox', { name: 'carol' }));
    expect(screen.queryByRole('checkbox', { name: 'alice' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 accounts' }));

    await waitFor(() =>
      expect(calls).toEqual([
        { cmd: 'move_entries', args: { entryIds: ['bob', 'carol'], groupId: 'work' } },
      ]),
    );
  });

  it('leaves out a ticked account the switch hides again', async () => {
    const calls = mockCommands({ move_entries: () => null });
    render(() => (
      <AddAccounts
        group={work}
        entries={[entry('bob', null), entry('carol', 'home')]}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    ));

    fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }));
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'carol' }));
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 account' }));

    await waitFor(() =>
      expect(calls).toEqual([
        { cmd: 'move_entries', args: { entryIds: ['bob'], groupId: 'work' } },
      ]),
    );
  });

  it('says when every account has a group, and can still list them', async () => {
    render(() => (
      <AddAccounts
        group={work}
        entries={[entry('alice', 'work'), entry('carol', 'home')]}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    ));

    expect(await screen.findByText('Every account is already in a group.')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByRole('checkbox', { name: 'carol' })).toBeTruthy();
    expect(screen.queryByText('Every account is already in a group.')).toBeNull();
  });

  it.each([
    ['no other account has a group', [entry('alice', 'work'), entry('bob', null)]],
    ['every account is in this one', [entry('alice', 'work')]],
  ])('has no switch when %s', async (_, entries) => {
    render(() => (
      <AddAccounts group={work} entries={entries} onClose={vi.fn()} onMoved={vi.fn()} />
    ));

    await screen.findByRole('dialog');
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('adds once, and stays open while it does', async () => {
    const answer = deferred<null>();
    const calls = mockCommands({ move_entries: () => answer.promise });
    const onClose = vi.fn();
    const onMoved = vi.fn();
    render(() => (
      <AddAccounts
        group={work}
        entries={[entry('bob', null)]}
        onClose={onClose}
        onMoved={onMoved}
      />
    ));

    fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }));
    const add = screen.getByRole('button', { name: 'Add 1 account' });
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    answer.resolve(null);

    await waitFor(() => expect(onMoved).toHaveBeenCalledOnce());
    // Nor again while it slides away.
    fireEvent.click(add);
    expect(calls).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says why adding failed, and can be closed then', async () => {
    mockCommands({
      move_entries: () => {
        throw appError('GroupNotFound', 'no such group');
      },
    });
    const onClose = vi.fn();
    render(() => (
      <AddAccounts
        group={work}
        entries={[entry('bob', null)]}
        onClose={onClose}
        onMoved={vi.fn()}
      />
    ));

    fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 account' }));

    expect((await screen.findByRole('alert')).textContent).toContain('no such group');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('sends only the ticked accounts it still shows', async () => {
    const calls = mockCommands({ move_entries: () => null });
    const bob = entry('bob', null);
    const carol = entry('carol', null);
    const [entries, setEntries] = createSignal([bob, carol]);
    render(() => (
      <AddAccounts group={work} entries={entries()} onClose={vi.fn()} onMoved={vi.fn()} />
    ));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'carol' }));

    setEntries([carol]);
    expect(screen.getByRole('button', { name: 'Add 1 account' })).toBeTruthy();

    // One that comes back is still ticked, and says so.
    setEntries([bob, carol]);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'bob' }).checked).toBe(true);

    setEntries([entry('dave', null)]);
    const add = screen.getByRole<HTMLButtonElement>('button', { name: 'Add accounts' });
    expect(add.disabled).toBe(true);

    setEntries([carol]);
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 account' }));
    await waitFor(() =>
      expect(calls).toEqual([
        { cmd: 'move_entries', args: { entryIds: ['carol'], groupId: 'work' } },
      ]),
    );
  });

  it('stays as it was while it slides away after adding', async () => {
    mockCommands({ move_entries: () => null });
    const [entries, setEntries] = createSignal([entry('bob', null)]);
    const onMoved = vi.fn(() => setEntries([entry('bob', 'work')]));
    render(() => (
      <AddAccounts group={work} entries={entries()} onClose={vi.fn()} onMoved={onMoved} />
    ));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }));

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 account' }));

    // The list was read again before the dialog closes.
    await waitFor(() => expect(onMoved).toHaveBeenCalledOnce());
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'bob' }).checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Add 1 account' })).toBeTruthy();
    expect(screen.queryByText('Every account is already in this group.')).toBeNull();
  });

  it('starts over, and works, when reopened before it has slid away', async () => {
    release = holdExitAnimations();
    const calls = mockCommands({ move_entries: () => null });
    const [group, setGroup] = createSignal<typeof work | null>(work);
    const onClose = vi.fn(() => setGroup(null));
    render(() => (
      <AddAccounts
        group={group()}
        entries={[entry('bob', null)]}
        onClose={onClose}
        onMoved={() => setGroup(null)}
      />
    ));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 account' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 account', hidden: true }));
    expect(calls).toHaveLength(1);

    setGroup(work);
    await settle();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'bob' }).checked).toBe(false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'bob' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 account' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    await settle();

    setGroup(work);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});
