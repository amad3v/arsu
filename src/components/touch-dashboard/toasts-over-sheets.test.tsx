import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { afterEach, expect, it, vi } from 'vitest';

import { stubPrefersDark } from '@cpt/testing/color-scheme';
import { dialogSettled } from '@cpt/testing/dialog';
import { mockCommands } from '@cpt/testing/ipc';
import { GlobalToaster, toaster } from '@cpt/toaster';

import { TouchDashboard } from '.';

import type { EntrySummary } from '@app-types/api';

// The touch interface (Android).
vi.mock('@cpt/touch-ui', () => ({ isTouchUi: () => true }));

const account = (id: string): EntrySummary => ({
  id,
  issuer: null,
  accountLabel: id,
  otpType: 'totp',
  digits: 6,
  period: 30,
  groupId: 'work',
});

afterEach(() => {
  toaster.remove();
});

async function openActions(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
  return screen.findByRole('dialog', { name });
}

async function renderDashboard() {
  stubPrefersDark(false);
  let entries = [account('alice'), account('bob')];
  const calls = mockCommands({
    get_settings: () => ({
      theme: 'system',
      autoLockMinutes: 5,
      clipboardClearSeconds: 20,
      oneGroupOpen: false,
    }),
    list_entries: () => entries,
    list_groups: () => [{ id: 'work', name: 'Work', folded: false }],
    get_current_code: () => ({ code: '123456', expiresInSeconds: 20, nextCode: '654321' }),
    move_entries: (args) => {
      const { entryIds, groupId } = args as { entryIds: string[]; groupId: string | null };
      entries = entries.map((entry) =>
        entryIds.includes(entry.id) ? { ...entry, groupId } : entry,
      );
      return null;
    },
  });
  render(() => (
    <>
      <TouchDashboard onLocked={vi.fn()} />
      <GlobalToaster />
    </>
  ));
  await screen.findByRole('list', { name: 'Work' });
  return calls;
}

async function leave(name: string) {
  const sheet = await openActions(name);
  await dialogSettled();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Leave group' }));
  const toast = await screen.findByRole('status', { name, description: 'left Work' });
  await waitFor(() => expect(toast.dataset.state).toBe('open'));
  return toast;
}

it('clears the messages off the screen when a sheet opens, and offers Undo again after', async () => {
  const calls = await renderDashboard();

  const first = await leave('alice');
  await openActions('bob');
  await waitFor(() => expect(first.dataset.state).toBe('closed'));

  // The withdrawn Undo is in the way of neither the next one nor its account.
  const sheet = screen.getByRole('dialog', { name: 'bob' });
  await dialogSettled();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Leave group' }));
  const second = await screen.findByRole('status', { name: 'bob', description: 'left Work' });
  fireEvent.click(within(second).getByRole('button', { name: 'Undo' }));
  await waitFor(() =>
    expect(calls.filter(({ cmd }) => cmd === 'move_entries').map(({ args }) => args)).toEqual([
      { entryIds: ['alice'], groupId: null },
      { entryIds: ['bob'], groupId: null },
      { entryIds: ['bob'], groupId: 'work' },
    ]),
  );
});

it('keeps a message that comes while a sheet is open', async () => {
  await renderDashboard();
  await openActions('bob');
  await dialogSettled();

  toaster.create({ type: 'error', title: "The entry list couldn't be refreshed" });

  // Hidden: the open sheet hides the rest of the page from assistive tech.
  const toast = await screen.findByRole('status', {
    name: "The entry list couldn't be refreshed",
    hidden: true,
  });
  await waitFor(() => expect(toast.dataset.state).toBe('open'));
  await dialogSettled();
  expect(toast.dataset.state).toBe('open');
  expect(screen.getByRole('dialog', { name: 'bob' })).toBeTruthy();
});

it('clears the messages when the settings page opens, but not for the search', async () => {
  await renderDashboard();
  const toast = await leave('alice');

  fireEvent.click(await screen.findByRole('button', { name: 'Search entries' }));
  await dialogSettled();
  expect(toast.dataset.state).toBe('open');
  fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

  await waitFor(() => expect(toast.dataset.state).toBe('closed'));
});

it('says who left on lines of their own, each cut short rather than wrapped', async () => {
  await renderDashboard();
  const toast = await leave('alice');

  // An account without a provider: its name is the title, not repeated.
  const lines = [...toast.querySelectorAll('.truncate')];
  expect(lines.map((line) => line.textContent)).toEqual(['alice', 'left Work']);
});
