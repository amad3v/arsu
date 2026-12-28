import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubPrefersDark } from '@cpt/testing/color-scheme';
import { appError, deferred, mockCommands } from '@cpt/testing/ipc';
import { toaster } from '@cpt/toaster';

import { FindDuplicates } from '.';

import type { EntrySummary } from '@app-types/api';
import type { CommandHandler } from '@cpt/testing/ipc';

function entry(id: string, accountLabel: string, groupId: string | null = null): EntrySummary {
  return { id, issuer: null, accountLabel, otpType: 'totp', digits: 6, period: 30, groupId };
}

const SETS = [
  [entry('a1', 'alice'), entry('a2', 'alice', 'work'), entry('a3', 'old phone')],
  [entry('b1', 'bob'), entry('b2', 'bobby')],
];

function renderDialog(handlers: Partial<Record<string, CommandHandler>>) {
  const calls = mockCommands({ find_duplicates: () => SETS, ...handlers });
  const onClose = vi.fn();
  const onRemoved = vi.fn();
  render(() => (
    <FindDuplicates
      open
      groups={[{ id: 'work', name: 'Work', folded: false }]}
      onClose={onClose}
      onRemoved={onRemoved}
    />
  ));
  const called = (cmd: string) => calls.filter((call) => call.cmd === cmd).map((c) => c.args);
  return { called, onClose, onRemoved };
}

const removeButton = (name: string | RegExp) =>
  screen.findByRole<HTMLButtonElement>('button', { name });

beforeEach(() => stubPrefersDark(false));
afterEach(() => toaster.remove());

describe('FindDuplicates', () => {
  it('shows which copy stays, and removes the others', async () => {
    const { called, onRemoved } = renderDialog({ remove_duplicates: () => null });

    const button = await removeButton('Remove 3 duplicates');
    const [alice] = screen.getAllByRole('listitem');
    expect(alice.textContent).toBe('Keep aliceRemove alice, in WorkRemove old phone');
    expect(called('remove_duplicates')).toEqual([]);
    fireEvent.click(button);

    await waitFor(() => expect(onRemoved).toHaveBeenCalledExactlyOnceWith(['a2', 'a3', 'b2']));
    expect(called('remove_duplicates')).toEqual([{ entryIds: ['a2', 'a3', 'b2'] }]);
  });

  it('leaves an unticked account alone', async () => {
    const { called } = renderDialog({ remove_duplicates: () => null });

    fireEvent.click(await screen.findByRole('checkbox', { name: /Keep alice/ }));
    fireEvent.click(await removeButton('Remove 1 duplicate'));
    await waitFor(() => expect(called('remove_duplicates')).toEqual([{ entryIds: ['b2'] }]));
  });

  it('has nothing to remove once every account is unticked', async () => {
    renderDialog({});
    for (const box of await screen.findAllByRole('checkbox')) fireEvent.click(box);
    expect((await removeButton('Remove duplicates')).disabled).toBe(true);
  });

  it('says so when there are none', async () => {
    renderDialog({ find_duplicates: () => [] });
    expect((await screen.findByRole('status')).textContent).toMatch(/^No duplicates/);
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('shows why it could not look', async () => {
    renderDialog({
      find_duplicates: () => {
        throw appError('Locked', 'the vault is locked');
      },
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/vault is locked/i);
  });

  it('looks again when the accounts changed meanwhile', async () => {
    let looks = 0;
    const { onRemoved } = renderDialog({
      find_duplicates: () => (++looks === 1 ? SETS : SETS.slice(1)),
      remove_duplicates: () => {
        throw appError('NotADuplicate', 'the accounts have changed');
      },
    });

    fireEvent.click(await removeButton('Remove 3 duplicates'));

    expect(await removeButton('Remove 1 duplicate')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/accounts have changed/i);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('cannot be closed, or remove twice, while it removes', async () => {
    const saved = deferred<null>();
    const { called, onClose, onRemoved } = renderDialog({ remove_duplicates: () => saved.promise });

    const button = await removeButton('Remove 3 duplicates');
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    saved.resolve(null);
    await waitFor(() => expect(onRemoved).toHaveBeenCalledOnce());
    expect(called('remove_duplicates')).toHaveLength(1);
  });
});
