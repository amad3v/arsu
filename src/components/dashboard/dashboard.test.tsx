import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { Show } from 'solid-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubPrefersDark } from '@cpt/testing/color-scheme';
import { mockCommands } from '@cpt/testing/ipc';
import { GlobalToaster, toaster } from '@cpt/toaster';

import { Dashboard } from '.';

import type { CodeResponse, EntrySummary, Group } from '@app-types/api';
import type { DeleteEntryProps } from '@cpt/delete-entry';
import type { CommandCall, CommandHandler } from '@cpt/testing/ipc';

// The dialogs belong to their own components and tests; here they render nothing.
vi.mock('@cpt/add-entry-dialog', () => ({ AddEntryDialog: () => null }));
vi.mock('@cpt/import-dialog', () => ({ ImportDialog: () => null }));
vi.mock('@cpt/export-dialogs', () => ({
  ExportVaultDialog: () => null,
  ExportEntryQrModal: () => null,
}));
// The delete dialog is only a button that says which entry it would delete.
vi.mock('@cpt/delete-entry', () => ({
  DeleteEntry: (props: DeleteEntryProps) => (
    <Show when={props.entry}>
      {(entry) => (
        <button type={'button'} onClick={() => props.onDeleted(entry())}>
          {`Delete ${entry().issuer}?`}
        </button>
      )}
    </Show>
  ),
}));

const entries: EntrySummary[] = [
  {
    id: 'gh',
    issuer: 'GitHub',
    accountLabel: 'alice',
    otpType: 'totp',
    digits: 6,
    period: 30,
    groupId: null,
  },
  {
    id: 'bob',
    issuer: null,
    accountLabel: 'bob@example.com',
    otpType: 'totp',
    digits: 8,
    period: 60,
    groupId: null,
  },
  {
    id: 'aws',
    issuer: 'AWS',
    accountLabel: 'root',
    otpType: 'hotp',
    digits: 6,
    period: null,
    groupId: null,
  },
];

const codes: Record<string, CodeResponse> = {
  gh: { code: '123456', expiresInSeconds: 20, nextCode: '654321' },
  bob: { code: '11112222', expiresInSeconds: 50, nextCode: '33334444' },
  aws: { code: '999000', expiresInSeconds: null, nextCode: null },
};

let calls: CommandCall[];
const onLocked = vi.fn();

const searchField = () => screen.getByRole('combobox', { name: 'Search entries' });
const rowTitles = () =>
  screen.getAllByRole('row').map((row) => row.querySelector('.font-medium span')?.textContent);
const copied = () => calls.filter((call) => call.cmd === 'copy_code').map((call) => call.args);

async function renderDashboard() {
  render(() => <Dashboard onLocked={onLocked} />);
  // Wait until both TOTP codes are on screen.
  await screen.findByRole('button', { name: /Copy the code for GitHub/ });
  await screen.findByRole('button', { name: /Copy the code for bob@example.com/ });
}

/** A click on a menu item needs a pointer: jsdom chooses it from the keyboard, `downs` items down. */
async function chooseMenuItem(name: string, downs: number) {
  const item = await screen.findByRole('menuitem', { name });
  const menu = screen.getByRole('menu');
  // One step at a time: the menu takes each key in turn.
  for (const key of ['Home', ...Array<string>(downs).fill('ArrowDown')]) {
    fireEvent.keyDown(menu, { key });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await waitFor(() => expect(item.hasAttribute('data-highlighted')).toBe(true));
  fireEvent.keyDown(menu, { key: 'Enter' });
}

beforeAll(() => {
  // jsdom has no layout, so no scrolling.
  Element.prototype.scrollIntoView = vi.fn();
});

afterAll(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

const handlers: Partial<Record<string, CommandHandler>> = {
  get_settings: () => ({
    theme: 'system',
    autoLockMinutes: 5,
    clipboardClearSeconds: 20,
    oneGroupOpen: false,
  }),
  list_entries: () => entries,
  list_groups: () => [],
  get_current_code: (args) =>
    codes[args !== undefined && 'entryId' in args ? String(args.entryId) : ''],
  copy_code: () => null,
  lock_vault: () => null,
};

// The toaster's toasts outlive a test's render: each test starts with none.
afterEach(() => {
  toaster.remove();
});

beforeEach(() => {
  onLocked.mockClear();
  stubPrefersDark(false);
  calls = mockCommands(handlers);
});

describe('Dashboard', () => {
  it('opens the groups from the settings menu, and reads the list again after a change', async () => {
    calls = mockCommands({ ...handlers, create_group: () => 'work' });
    await renderDashboard();
    const reads = () => calls.filter((call) => call.cmd === 'list_groups').length;

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await chooseMenuItem('Groups…', 3);
    const dialog = await screen.findByRole('dialog', { name: 'Groups' });
    fireEvent.input(within(dialog).getByLabelText('New group'), { target: { value: 'Work' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(reads()).toBe(2));
  });

  it('finds duplicates from the settings menu, and reads the list again once they are gone', async () => {
    calls = mockCommands({
      ...handlers,
      find_duplicates: () => [entries.slice(0, 2)],
      remove_duplicates: () => null,
    });
    await renderDashboard();
    const reads = () => calls.filter((call) => call.cmd === 'list_entries').length;

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await chooseMenuItem('Find duplicates…', 4);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove 1 duplicate' }));

    await waitFor(() => expect(reads()).toBe(2));
  });

  it('syncs from the header, and shows what a sync brought', async () => {
    calls = mockCommands(
      {
        ...handlers,
        get_sync_overview: () => ({
          thisDevice: { id: 'aa', name: 'Computer', fingerprint: 'AAAA', addedAt: 1 },
          devices: [],
        }),
        import_sync_file: () => ({
          peerName: 'Pixel',
          added: 1,
          updated: 0,
          deleted: 0,
          paired: false,
        }),
      },
      { events: true },
    );
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Sync' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open a sync file' }));

    await screen.findByText('Synced with Pixel: 1 account added.');
    await waitFor(() =>
      expect(calls.filter((call) => call.cmd === 'list_entries')).toHaveLength(2),
    );
  });

  it("heads the list with the app's logo, its name and the entry count, as on Android", async () => {
    await renderDashboard();

    const title = screen.getByRole('heading', { level: 1, name: 'Arsu' });
    const header = title.closest('header');
    expect(header?.querySelector('img')).not.toBeNull();
    expect(header?.textContent).toContain('3 entries');
    // The theme is chosen in the settings menu, not beside it.
    expect(screen.queryByRole('button', { name: /^Theme/ })).toBeNull();
  });

  it('lists the entries by issuer, then account, with the search focused', async () => {
    await renderDashboard();

    expect(rowTitles()).toEqual(['AWS', 'bob@example.com', 'GitHub']);
    expect(document.activeElement).toBe(searchField());
    expect(screen.getByText('3 entries')).toBeTruthy();
  });

  it('fetches TOTP codes, but never an HOTP code the user has not asked for', async () => {
    await renderDashboard();

    const fetched = calls
      .filter((call) => call.cmd === 'get_current_code')
      .map((call) => call.args);
    expect(fetched).toHaveLength(2);
    expect(fetched).toEqual(expect.arrayContaining([{ entryId: 'bob' }, { entryId: 'gh' }]));
  });

  it('filters as the user types, and copies the top match on Enter', async () => {
    await renderDashboard();

    fireEvent.input(searchField(), { target: { value: 'GIT' } });
    expect(rowTitles()).toEqual(['GitHub']);
    expect(screen.getByText('1 of 3 entries')).toBeTruthy();

    fireEvent.keyDown(searchField(), { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe(
        'Copied the code for GitHub (alice). The clipboard clears in 20 seconds.',
      );
    });
    expect(copied()).toEqual([{ code: '123456' }]);
  });

  it('moves the highlight with the arrow keys', async () => {
    await renderDashboard();

    fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
    const highlighted = screen
      .getAllByRole('row')
      .filter((row) => row.getAttribute('aria-current'));
    expect(highlighted.map((row) => within(row).getByText('bob@example.com'))).toHaveLength(1);
    // Exposed to assistive tech, not just visually: the search
    // field's active descendant follows the arrow keys.
    expect(searchField().getAttribute('aria-activedescendant')).toBe(highlighted[0]?.id);

    fireEvent.keyDown(searchField(), { key: 'Enter' });
    await waitFor(() => expect(copied()).toEqual([{ code: '11112222' }]));
  });

  it('selects a row on click and copies its code on double-click', async () => {
    await renderDashboard();
    searchField().blur();

    const bob = screen.getAllByRole('row')[1];
    fireEvent.mouseDown(within(bob).getByText('bob@example.com'));
    expect(document.activeElement).toBe(searchField());
    expect(bob.getAttribute('aria-current')).toBe('true');

    fireEvent.dblClick(within(bob).getByText('bob@example.com'));
    await waitFor(() => expect(copied()).toEqual([{ code: '11112222' }]));
  });

  it('generates and copies an HOTP code on Enter', async () => {
    await renderDashboard();

    fireEvent.keyDown(searchField(), { key: 'Enter' });
    await waitFor(() => expect(copied()).toEqual([{ code: '999000' }]));
    expect(
      screen.getByRole('button', { name: 'Copy the code for AWS (root): 999 000' }),
    ).toBeTruthy();
  });

  it('clears the search on Escape', async () => {
    await renderDashboard();

    fireEvent.input(searchField(), { target: { value: 'nothing like this' } });
    expect(screen.getByText('No entries match “nothing like this”')).toBeTruthy();

    fireEvent.keyDown(searchField(), { key: 'Escape' });
    expect(rowTitles()).toHaveLength(3);
  });

  it('takes "/" in the empty search as the shortcut, not as text', async () => {
    await renderDashboard();

    expect(fireEvent.keyDown(searchField(), { key: '/' })).toBe(false);

    fireEvent.input(searchField(), { target: { value: 'a' } });
    expect(fireEvent.keyDown(searchField(), { key: '/' })).toBe(true);
  });

  it("clears the search with the button in the hint's place", async () => {
    await renderDashboard();
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();

    fireEvent.input(searchField(), { target: { value: 'git' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));

    expect(rowTitles()).toHaveLength(3);
    expect((searchField() as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(searchField());
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('comes back to the search on "/" and locks on Ctrl+L', async () => {
    await renderDashboard();
    searchField().blur();

    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(searchField());

    fireEvent.keyDown(document.body, { key: 'l', ctrlKey: true });
    await waitFor(() => expect(onLocked).toHaveBeenCalledOnce());
    expect(calls.some((call) => call.cmd === 'lock_vault')).toBe(true);
  });

  it('lists the accounts under their groups, and the arrow keys skip a collapsed one', async () => {
    calls = mockCommands({
      ...handlers,
      list_entries: () =>
        entries.map((entry) => (entry.id === 'gh' ? { ...entry, groupId: 'work' } : entry)),
      list_groups: () => [{ id: 'work', name: 'Work', folded: false }],
    });
    await renderDashboard();

    expect(screen.getByRole('grid', { name: 'Work' })).toBeTruthy();
    expect(screen.getByRole('grid', { name: 'Entries' })).toBeTruthy();
    expect(screen.getByText('3 entries, 1 group')).toBeTruthy();
    expect(rowTitles()).toEqual(['GitHub', 'AWS', 'bob@example.com']);

    const work = screen.getByRole('button', { name: /^Work/ });
    // As a real click does first: the accordion takes no click without it.
    work.focus();
    fireEvent.click(work);
    await waitFor(() => expect(screen.queryByRole('grid', { name: 'Work' })).toBeNull());
    fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
    await waitFor(() =>
      expect(searchField().getAttribute('aria-activedescendant')).toContain('bob'),
    );
  });

  it('comes back after a lock with the groups collapsed that were', async () => {
    let folded: unknown = [];
    calls = mockCommands({
      ...handlers,
      list_entries: () =>
        entries.map((entry) => (entry.id === 'gh' ? { ...entry, groupId: 'work' } : entry)),
      list_groups: () => [
        { id: 'work', name: 'Work', folded: Array.isArray(folded) && folded.includes('work') },
      ],
      fold_groups: (args) => {
        folded = args !== undefined && 'groupIds' in args ? args.groupIds : folded;
        return null;
      },
    });
    await renderDashboard();
    const work = screen.getByRole('button', { name: /^Work/ });
    work.focus();
    fireEvent.click(work);
    await waitFor(() => expect(folded).toEqual(['work']));

    cleanup();
    render(() => <Dashboard onLocked={onLocked} />);
    await screen.findByRole('button', { name: /Copy the code for bob/ });

    expect(screen.getByRole('button', { name: /^Work/ }).ariaExpanded).toBe('false');
    expect(rowTitles()).toEqual(['AWS', 'bob@example.com']);
  });

  it('has no row to copy or to highlight with every group collapsed, and searches in them', async () => {
    calls = mockCommands({
      ...handlers,
      list_entries: () => entries.map((entry) => ({ ...entry, groupId: 'work' })),
      list_groups: () => [{ id: 'work', name: 'Work', folded: false }],
    });
    await renderDashboard();
    expect(searchField().getAttribute('aria-expanded')).toBe('true');

    const trigger = screen.getByRole('button', { name: /^Work/ });
    trigger.focus();
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.queryAllByRole('row')).toEqual([]));
    expect(searchField().getAttribute('aria-activedescendant')).toBeNull();
    expect(searchField().getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-disabled')).toBeNull();
    fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
    fireEvent.keyDown(searchField(), { key: 'Enter' });

    fireEvent.input(searchField(), { target: { value: 'aws' } });
    expect(rowTitles()).toEqual(['AWS']);
    expect(searchField().getAttribute('aria-expanded')).toBe('true');
    // Its heading does nothing during a search, and says so.
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(searchField(), { key: 'Escape' });
    expect(screen.queryAllByRole('row')).toEqual([]);
    expect(trigger.getAttribute('aria-disabled')).toBeNull();

    // Neither copied, nor an HOTP code used up.
    expect(copied()).toEqual([]);
    expect(calls).not.toContainEqual({ cmd: 'get_current_code', args: { entryId: 'aws' } });
  });

  /** Handlers for a vault of `groups` that a sync can change. */
  const syncable = (read: () => { entries: EntrySummary[]; groups: Group[] }) => ({
    ...handlers,
    list_entries: () => read().entries,
    list_groups: () => read().groups,
    get_sync_overview: () => ({
      thisDevice: { id: 'aa', name: 'Computer', fingerprint: 'AAAA', addedAt: 1 },
      devices: [],
    }),
    import_sync_file: () => ({
      peerName: 'Pixel',
      added: 0,
      updated: 1,
      deleted: 0,
      paired: false,
    }),
  });

  async function sync() {
    fireEvent.click(screen.getByRole('button', { name: 'Sync' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open a sync file' }));
  }

  it("keeps the rows in place when a sync changes the case of their group's name", async () => {
    let name = 'Work';
    calls = mockCommands(
      syncable(() => ({
        entries: entries.map((entry) => ({ ...entry, groupId: 'work' })),
        groups: [{ id: 'work', name, folded: false }],
      })),
      { events: true },
    );
    await renderDashboard();
    const rows = screen.getAllByRole('row');

    name = 'WORK';
    await sync();

    // Behind the sync dialog, so hidden from assistive tech for now.
    await screen.findByRole('grid', { name: 'WORK', hidden: true });
    expect(screen.getAllByRole('row', { hidden: true })).toEqual(rows);
    expect(rows.every((row) => row.isConnected)).toBe(true);
  });

  it('keeps the accounts of a renamed group on screen, with another group collapsed', async () => {
    // A group's id is its lowercased name, so a rename moves its accounts to a new id.
    let group: Group = { id: 'work', name: 'Work', folded: false };
    calls = mockCommands(
      syncable(() => ({
        entries: entries.map((entry) => ({
          ...entry,
          groupId: entry.id === 'aws' ? 'home' : group.id,
        })),
        groups: [{ id: 'home', name: 'Home', folded: false }, group],
      })),
      { events: true },
    );
    await renderDashboard();
    const homeTrigger = screen.getByRole('button', { name: /^Home/ });
    homeTrigger.focus();
    fireEvent.click(homeTrigger);
    await waitFor(() => expect(homeTrigger.getAttribute('aria-expanded')).toBe('false'));

    group = { id: 'job', name: 'Job', folded: false };
    await sync();

    const grid = await screen.findByRole('grid', { name: 'Job', hidden: true });
    expect(within(grid).getAllByRole('row', { hidden: true })).toHaveLength(2);
    expect(homeTrigger.getAttribute('aria-expanded')).toBe('false');
  });

  /**
   * A vault with a Work and an empty Home group, where moving an account works.
   * The list takes a while to answer, so that a dialog that didn't wait for it
   * would give focus to a row about to be replaced.
   */
  function movable(groupOf: Record<string, string | null>) {
    return mockCommands({
      ...handlers,
      list_entries: async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return entries.map((entry) => ({ ...entry, groupId: groupOf[entry.id] ?? null }));
      },
      list_groups: () => [
        { id: 'home', name: 'Home', folded: false },
        { id: 'work', name: 'Work', folded: false },
      ],
      move_entries: (args) => {
        const { entryIds, groupId } = args as { entryIds: string[]; groupId: string | null };
        for (const id of entryIds) groupOf[id] = groupId;
        return null;
      },
    });
  }

  const actionsName = 'More actions for GitHub (alice)';
  const actions = () => screen.getByRole('button', { name: actionsName });

  async function openMove() {
    actions().focus();
    fireEvent.click(actions());
    await chooseMenuItem('Move to group…', 1);
    return screen.findByRole('dialog', { name: 'Move GitHub (alice) to a group' });
  }

  async function move(to: string) {
    const dialog = await openMove();
    // As a user would: the dialog has taken focus by the time they choose.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.click(within(dialog).getByRole('button', { name: to }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  it('moves an account from its menu, and gives focus back to its new row', async () => {
    calls = movable({ gh: 'work' });
    await renderDashboard();
    const before = actions();

    await move('Home');

    expect(within(screen.getByRole('grid', { name: 'Home' })).getAllByRole('row')).toHaveLength(1);
    expect(actions()).not.toBe(before);
    await waitFor(() => expect(document.activeElement).toBe(actions()));
  });

  it('gives focus to the search after a move into a collapsed group', async () => {
    calls = movable({ gh: 'work', aws: 'home' });
    await renderDashboard();
    const home = screen.getByRole('button', { name: /^Home/ });
    home.focus();
    fireEvent.click(home);
    await waitFor(() => expect(home.getAttribute('aria-expanded')).toBe('false'));

    await move('Home');

    expect(screen.queryByRole('button', { name: actionsName })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(searchField()));
  });

  async function leaveGroup() {
    actions().focus();
    fireEvent.click(actions());
    await chooseMenuItem('Leave group', 2);
    return screen.findByRole('status', { name: 'GitHub', description: 'alice left Work' });
  }

  it('leaves the group from the menu, with Undo, and keeps focus on the row', async () => {
    calls = movable({ gh: 'work' });
    render(() => <GlobalToaster />);
    await renderDashboard();
    const before = actions();

    const toast = await leaveGroup();

    const plain = screen.getByRole('grid', { name: 'Entries' });
    expect(within(plain).getAllByRole('row')).toHaveLength(3);
    expect(actions()).not.toBe(before);
    await waitFor(() => expect(document.activeElement).toBe(actions()));

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('grid', { name: 'Work' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(actions()));
    expect(calls.filter((call) => call.cmd === 'move_entries').map((call) => call.args)).toEqual([
      { entryIds: ['gh'], groupId: null },
      { entryIds: ['gh'], groupId: 'work' },
    ]);
  });

  it('gives focus to the search when Undo puts the account in a collapsed group', async () => {
    calls = movable({ gh: 'work', aws: 'work' });
    render(() => <GlobalToaster />);
    await renderDashboard();
    const toast = await leaveGroup();
    const work = screen.getByRole('button', { name: /^Work/ });
    work.focus();
    fireEvent.click(work);
    await waitFor(() => expect(work.getAttribute('aria-expanded')).toBe('false'));

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: actionsName })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(searchField()));
  });

  it('offers to leave a group only to an account in one', async () => {
    calls = movable({ gh: null });
    await renderDashboard();

    fireEvent.click(actions());

    expect(await screen.findByRole('menuitem', { name: 'Move to group…' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Leave group' })).toBeNull();
  });

  it('withdraws Undo once the account has moved from its menu', async () => {
    calls = movable({ gh: 'work' });
    render(() => <GlobalToaster />);
    await renderDashboard();

    const toast = await leaveGroup();
    await move('Work');

    await waitFor(() => expect(toast.dataset.state).toBe('closed'));
  });

  it('withdraws Undo once the account is deleted', async () => {
    calls = movable({ gh: 'work' });
    render(() => <GlobalToaster />);
    await renderDashboard();

    const toast = await leaveGroup();
    fireEvent.click(actions());
    await chooseMenuItem('Delete…', 2);
    const confirm = await screen.findByRole('button', { name: 'Delete GitHub?' });
    expect(toast.dataset.state).toBe('open');
    fireEvent.click(confirm);

    await waitFor(() => expect(toast.dataset.state).toBe('closed'));
  });

  it('withdraws Undo once the account has moved from a group heading', async () => {
    calls = movable({ gh: 'work' });
    render(() => <GlobalToaster />);
    await renderDashboard();

    const toast = await leaveGroup();
    fireEvent.click(screen.getByRole('button', { name: 'Add accounts to Home' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add accounts to Home' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'GitHub (alice)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1 account' }));
    await waitFor(() => expect(toast.dataset.state).toBe('closed'));
  });

  it('goes from the empty picker to the Groups screen, and keeps focus there', async () => {
    await renderDashboard();
    const picker = await openMove();

    fireEvent.click(within(picker).getByRole('button', { name: 'Create a group' }));

    const groups = await screen.findByRole('dialog', { name: 'Groups' });
    await waitFor(() => expect(screen.getAllByRole('dialog')).toEqual([groups]));
    await waitFor(() => expect(groups.contains(document.activeElement)).toBe(true));
  });

  it('adds accounts from a group heading, also during a search, and keeps focus there', async () => {
    calls = movable({ gh: 'work' });
    await renderDashboard();
    fireEvent.input(searchField(), { target: { value: 'git' } });
    const add = screen.getByRole('button', { name: 'Add accounts to Work' });
    add.focus();
    fireEvent.click(add);

    const dialog = await screen.findByRole('dialog', { name: 'Add accounts to Work' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'AWS (root)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1 account' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls).toContainEqual({
      cmd: 'move_entries',
      args: { entryIds: ['aws'], groupId: 'work' },
    });
    await waitFor(() => expect(document.activeElement).toBe(add));
    expect(add.isConnected).toBe(true);
  });

  it('gives focus back to the heading of an empty group that got its first account', async () => {
    calls = movable({ gh: 'work' });
    await renderDashboard();
    const add = () => screen.getByRole('button', { name: 'Add accounts to Home' });
    add().focus();
    fireEvent.click(add());

    const dialog = await screen.findByRole('dialog', { name: 'Add accounts to Home' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'AWS (root)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1 account' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('grid', { name: 'Home' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(add()));
  });
});
