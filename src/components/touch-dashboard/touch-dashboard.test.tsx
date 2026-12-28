import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { Show } from 'solid-js';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

import { useSettings } from '@cpt/settings';
import { stubPrefersDark } from '@cpt/testing/color-scheme';
import { appError, deferred, mockCommands } from '@cpt/testing/ipc';
import { GlobalToaster, toaster } from '@cpt/toaster';

import { TouchDashboard } from '.';

import type { CodeResponse, EntrySummary } from '@app-types/api';
import type { AddEntryModalProps } from '@cpt/add-entry-dialog';
import type { DeleteEntryProps } from '@cpt/delete-entry';
import type * as ExportDialogs from '@cpt/export-dialogs';
import type { ExportEntryQrModalProps, ExportVaultModalProps } from '@cpt/export-dialogs';
import type { QrScannerProps } from '@cpt/qr-scanner';
import type { CommandCall } from '@cpt/testing/ipc';

// The dialogs belong to their own components and tests; here they render nothing.
vi.mock('@cpt/add-entry-dialog', () => ({
  AddEntryModal: (props: AddEntryModalProps) => (
    <Show when={props.open}>
      <p>{'Add entry dialog'}</p>
    </Show>
  ),
}));
vi.mock('@cpt/import-dialog', () => ({ ImportModal: () => null }));
// The export dialog is only a button that reports a saved backup, and closes.
vi.mock('@cpt/export-dialogs', async (importOriginal) => ({
  ...(await importOriginal<typeof ExportDialogs>()),
  ExportVaultModal: (props: ExportVaultModalProps) => (
    <Show when={props.open}>
      <button
        type={'button'}
        onClick={() => {
          props.onResult?.();
          props.onExitComplete?.();
        }}
      >
        {'Save the backup'}
      </button>
    </Show>
  ),
  // The QR code dialog only says which entry it was opened for.
  ExportEntryQrModal: (props: ExportEntryQrModalProps) => (
    <Show when={props.entry}>{(entry) => <p>{`QR code for ${entry().issuer}`}</p>}</Show>
  ),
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
vi.mock('@cpt/about-dialog', () => ({ AboutDialog: () => null }));
// The camera is the scanner's own business: here it reads a code at a tap,
// and says which codes it would accept.
const SCANNED = 'otpauth://totp/Example:bob?secret=JBSWY3DPEHPK3PXP&issuer=Example';
vi.mock('@cpt/qr-scanner', () => ({
  QrScanner: (props: QrScannerProps) => (
    <Show when={props.open}>
      <button type={'button'} onClick={() => props.onScan(SCANNED)}>
        {`${props.title}: fake scan`}
      </button>
      <p>{props.accept('https://example.com') ? 'accepts links' : 'only accounts'}</p>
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
  aws: { code: '999000', expiresInSeconds: null, nextCode: null },
};

let calls: CommandCall[];
const onLocked = vi.fn();
const called = (cmd: string) => calls.filter((call) => call.cmd === cmd).map((call) => call.args);

async function renderDashboard() {
  const { unmount } = render(() => <TouchDashboard onLocked={onLocked} />);
  await screen.findByRole('button', { name: /Copy the code for GitHub/ });
  return unmount;
}

/** A swipe from one `clientX` to another, with the click a browser may send after it. */
function swipe(row: HTMLElement, from: number, to: number) {
  const at = (clientX: number) => ({ clientX, clientY: 10, pointerId: 1, isPrimary: true });
  fireEvent.pointerDown(row, at(from));
  fireEvent.pointerMove(row, at((from + to) / 2));
  fireEvent.pointerMove(row, at(to));
  fireEvent.pointerUp(row, at(to));
  fireEvent.click(row);
}

/** The vault with its AWS account in the Work group, which `move` may refuse to change. */
function mockGrouped(move?: (groupId: string | null) => unknown) {
  let awsGroup: string | null = 'work';
  calls = mockCommands({
    list_entries: () =>
      entries.map((entry) => (entry.id === 'aws' ? { ...entry, groupId: awsGroup } : entry)),
    list_groups: () => [
      { id: 'work', name: 'Work', folded: false },
      { id: 'home', name: 'Home', folded: false },
    ],
    get_current_code: () => codes.gh,
    move_entries: (args) => {
      const groupId = (args as { groupId: string | null }).groupId;
      const answer = move?.(groupId) ?? null;
      awsGroup = groupId;
      return answer;
    },
  });
}

const undoToast = () => screen.getByRole('status', { name: 'AWS', description: 'root left Work' });
const awsRow = () =>
  screen.getByRole('button', { name: 'Generate and copy a code for AWS (root)' });

beforeAll(() => {
  // jsdom has neither.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.setPointerCapture = vi.fn();
});

afterAll(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  Reflect.deleteProperty(Element.prototype, 'setPointerCapture');
});

// The toaster's toasts outlive a test's render: each test starts with none.
afterEach(() => {
  toaster.remove();
});

beforeEach(() => {
  onLocked.mockClear();
  stubPrefersDark(false);
  calls = mockCommands({
    find_duplicates: () => [],
    get_settings: () => ({
      theme: 'system',
      autoLockMinutes: 5,
      clipboardClearSeconds: 20,
      oneGroupOpen: false,
    }),
    update_settings: () => ({
      theme: 'system',
      autoLockMinutes: 15,
      clipboardClearSeconds: 20,
      oneGroupOpen: false,
    }),
    list_entries: () => entries,
    list_groups: () => [],
    get_current_code: (args) =>
      codes[args !== undefined && 'entryId' in args ? String(args.entryId) : ''],
    copy_code: () => null,
    lock_vault: () => null,
  });
});

describe('TouchDashboard', () => {
  it('opens sync from the settings', async () => {
    calls = mockCommands(
      {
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
        biometric_status: () => ({
          supported: true,
          available: false,
          reason: 'not-enrolled',
          enabled: false,
        }),
        get_sync_overview: () => ({
          thisDevice: { id: 'aa', name: 'Pixel', fingerprint: 'AAAA', addedAt: 1 },
          devices: [],
        }),
      },
      { events: true },
    );
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: /Sync with your devices/ }));

    expect(await screen.findByRole('button', { name: 'Pair a new device' })).toBeTruthy();
  });

  it('opens the groups from the settings', async () => {
    await renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Groups' }));
    expect(await screen.findByRole('dialog', { name: 'Groups' })).toBeTruthy();
  });

  it('looks for duplicates from the settings', async () => {
    await renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Find duplicates' }));
    expect(await screen.findByText(/^No duplicates/)).toBeTruthy();
  });

  it('changes the master password from the settings', async () => {
    await renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change master password' }));
    expect(await screen.findByLabelText('Current password', { selector: 'input' })).toBeTruthy();
  });

  it('copies a code with a tap on its row', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: /Copy the code for GitHub/ }));

    await waitFor(() => expect(called('copy_code')).toEqual([{ code: '123456' }]));
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('generates an HOTP code only on a tap, then copies it', async () => {
    await renderDashboard();
    expect(called('get_current_code')).toEqual([{ entryId: 'gh' }]);

    fireEvent.click(
      screen.getByRole('button', { name: 'Generate and copy a code for AWS (root)' }),
    );

    await waitFor(() => expect(called('copy_code')).toEqual([{ code: '999000' }]));
    expect(called('get_current_code')).toContainEqual({ entryId: 'aws' });
  });

  it("opens an entry's actions in a sheet", async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for AWS (root)' }));

    const sheet = await screen.findByRole('dialog', { name: 'AWS (root)' });
    expect(within(sheet).getByRole('button', { name: 'Generate the next code' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Show QR code' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Move to group' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('moves an account to a group from its sheet', async () => {
    const groupOf: Record<string, string | null> = {};
    calls = mockCommands({
      get_settings: () => ({
        theme: 'system',
        autoLockMinutes: 5,
        clipboardClearSeconds: 20,
        oneGroupOpen: false,
      }),
      list_entries: () =>
        entries.map((entry) => ({ ...entry, groupId: groupOf[entry.id] ?? null })),
      list_groups: () => [{ id: 'work', name: 'Work', folded: false }],
      get_current_code: (args) =>
        codes[args !== undefined && 'entryId' in args ? String(args.entryId) : ''],
      move_entries: () => {
        groupOf.gh = 'work';
        return null;
      },
    });
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for GitHub (alice)' }));
    const sheet = await screen.findByRole('dialog', { name: 'GitHub (alice)' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Move to group' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Work' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(called('move_entries')).toEqual([{ entryIds: ['gh'], groupId: 'work' }]);
    expect(within(screen.getByRole('list', { name: 'Work' })).getByText('GitHub')).toBeTruthy();
  });

  it('replaces the empty picker with the Groups screen', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for GitHub (alice)' }));
    const sheet = await screen.findByRole('dialog', { name: 'GitHub (alice)' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Move to group' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create a group' }));

    const groups = await screen.findByRole('dialog', { name: 'Groups' });
    expect(screen.getAllByRole('dialog')).toEqual([groups]);
  });

  it.each([
    ['Delete', 'Delete GitHub?'],
    ['Show QR code', 'QR code for GitHub'],
  ])('replaces the actions sheet with what %s opens', async (action, opened) => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for GitHub (alice)' }));
    const sheet = await screen.findByRole('dialog', { name: 'GitHub (alice)' });
    fireEvent.click(within(sheet).getByRole('button', { name: action }));

    expect(await screen.findByText(opened)).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'GitHub (alice)' })).toBeNull();
  });

  it('searches by issuer or account', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Search entries' }));
    fireEvent.input(screen.getByRole('textbox', { name: 'Search entries' }), {
      target: { value: 'git' },
    });

    expect(screen.getByRole('button', { name: /Copy the code for GitHub/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /for AWS/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close search' })).toBeTruthy();
  });

  it('adds, imports and exports from the + button, not the settings', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Add, import or export' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add or move entries' });
    for (const action of [
      /^Scan QR code/,
      /^Add entry/,
      /^Import entries/,
      /^Export encrypted backup/,
    ]) {
      expect(within(sheet).getByRole('button', { name: action })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const page = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(page).queryByRole('button', { name: /Import entries/ })).toBeNull();
    expect(within(page).queryByRole('button', { name: /Export/ })).toBeNull();
  });

  it('scans a QR code with the camera into a new entry', async () => {
    calls = mockCommands({
      get_settings: () => ({
        theme: 'system',
        autoLockMinutes: 5,
        clipboardClearSeconds: 20,
        oneGroupOpen: false,
      }),
      list_entries: () => entries,
      list_groups: () => [],
      get_current_code: () => codes.gh,
      add_entry_from_uri: () => 'gh',
    });
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Add, import or export' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add or move entries' });
    fireEvent.click(within(sheet).getByRole('button', { name: /^Scan QR code/ }));

    expect(await screen.findByText('only accounts')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Scan a QR code: fake scan' }));

    await waitFor(() => expect(called('add_entry_from_uri')).toEqual([{ uri: SCANNED }]));
  });

  it('says why a scanned account could not be added', async () => {
    calls = mockCommands({
      get_settings: () => ({
        theme: 'system',
        autoLockMinutes: 5,
        clipboardClearSeconds: 20,
        oneGroupOpen: false,
      }),
      list_entries: () => entries,
      list_groups: () => [],
      get_current_code: () => codes.gh,
      add_entry_from_uri: () => {
        throw appError('InvalidSecret', 'The secret is not valid base32.');
      },
    });
    // The error is a toast, which the app shell shows.
    render(() => <GlobalToaster />);
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Add, import or export' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add or move entries' });
    fireEvent.click(within(sheet).getByRole('button', { name: /^Scan QR code/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Scan a QR code: fake scan' }));

    expect(await screen.findByText('The secret is not valid base32.')).toBeTruthy();
  });

  it('replaces the + sheet with the dialog it opens', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Add, import or export' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add or move entries' });
    fireEvent.click(within(sheet).getByRole('button', { name: /^Add entry/ }));

    expect(await screen.findByText('Add entry dialog')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Add or move entries' })).toBeNull();
  });

  it('says a saved backup in a sheet, as an import, once its dialog closes', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Add, import or export' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add or move entries' });
    fireEvent.click(within(sheet).getByRole('button', { name: /^Export encrypted backup/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save the backup' }));

    const result = await screen.findByRole('dialog', { name: 'Export finished' });
    expect(within(result).getByRole('heading', { name: 'Backup saved' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save the backup' })).toBeNull();
  });

  it('locks the vault', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Lock vault' }));

    await waitFor(() => expect(onLocked).toHaveBeenCalledOnce());
    expect(called('lock_vault')).toHaveLength(1);
  });

  it('changes a setting from its page, through a sheet of choices', async () => {
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const page = await screen.findByRole('dialog', { name: 'Settings' });
    fireEvent.click(within(page).getByRole('button', { name: /Lock when idle for/ }));
    const choices = await screen.findByRole('radiogroup', { name: 'Lock when idle for' });
    expect(
      within(choices).getByRole('radio', { name: '5 minutes' }).getAttribute('aria-checked'),
    ).toBe('true');
    fireEvent.click(within(choices).getByRole('radio', { name: '15 minutes' }));

    await waitFor(() =>
      expect(called('update_settings')).toEqual([{ update: { autoLockMinutes: 15 } }]),
    );
  });

  it('opens the group of a new account before scrolling to it', async () => {
    let oneOpen = true;
    const handlers = {
      update_settings: () => ({
        theme: 'system',
        autoLockMinutes: 5,
        clipboardClearSeconds: 20,
        oneGroupOpen: oneOpen,
      }),
      list_entries: () =>
        entries.map((entry) => ({ ...entry, groupId: entry.id === 'gh' ? 'home' : 'work' })),
      list_groups: () => [
        { id: 'work', name: 'Work', folded: false },
        { id: 'home', name: 'Home', folded: false },
      ],
      get_current_code: () => codes.gh,
      add_entry_from_uri: () => 'aws',
    };
    calls = mockCommands(handlers);
    await renderDashboard();
    expect(screen.getByRole('list', { name: 'Work' })).toBeTruthy();
    // Switching the setting leaves the first group open. The store is the app's
    // one, shared by the tests: put back at the end.
    await useSettings().update({ oneGroupOpen: true });
    onTestFinished(async () => {
      oneOpen = false;
      // The test's own commands are gone by now, and a refused update is reverted.
      mockCommands(handlers);
      await useSettings().update({ oneGroupOpen: false });
    });
    expect(screen.getByRole('list', { name: 'Home' })).toBeTruthy();
    // A finger-sized heading.
    expect(screen.getByRole('button', { name: /^Home/ }).classList).toContain('min-h-12');
    expect(screen.queryByRole('list', { name: 'Work' })).toBeNull();
    // Whether the row was on screen when it was scrolled to.
    const scrolled: [id: string, onScreen: boolean][] = [];
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      scrolled.push([this.id, this.closest('[hidden]') === null]);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add, import or export' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Scan QR code/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Scan a QR code: fake scan' }));

    await waitFor(() => expect(scrolled).toEqual([['touch-entry-aws', true]]));
    scroll.mockRestore();
    expect(await screen.findByRole('list', { name: 'Work' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Home' })).toBeNull();
    // Listing and revealing an HOTP account uses up none of its codes.
    expect(called('get_current_code')).toEqual([{ entryId: 'gh' }]);
  });

  it('leaves the group on a swipe to the left, with Undo, and uses no HOTP code', async () => {
    mockGrouped();
    render(() => <GlobalToaster />);
    await renderDashboard();

    swipe(awsRow(), 400, 250);

    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(undoToast()).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Entries' })).getByText('AWS')).toBeTruthy();
    // In no group now: another swipe does nothing.
    swipe(awsRow(), 400, 250);
    fireEvent.click(undo);

    expect(await screen.findByRole('list', { name: 'Work' })).toBeTruthy();
    expect(called('move_entries')).toEqual([
      { entryIds: ['aws'], groupId: null },
      { entryIds: ['aws'], groupId: 'work' },
    ]);
    expect(called('get_current_code')).not.toContainEqual({ entryId: 'aws' });
  });

  it('shows amber under a swipe to the left, and blue under one to the right', async () => {
    mockGrouped();
    await renderDashboard();
    const at = (clientX: number) => ({ clientX, clientY: 10, pointerId: 1, isPrimary: true });
    const under = () => awsRow().closest('li')?.firstElementChild?.classList;

    fireEvent.pointerDown(awsRow(), at(200));
    fireEvent.pointerMove(awsRow(), at(150));
    expect([...(under() ?? [])]).toEqual(expect.arrayContaining(['bg-leave', 'text-leave-text']));
    expect(under()).not.toContain('bg-primary');

    fireEvent.pointerMove(awsRow(), at(250));
    expect([...(under() ?? [])]).toEqual(expect.arrayContaining(['bg-primary', 'text-white']));
    expect(under()).not.toContain('bg-leave');
  });

  it('tints the whole row when it is pressed, under its ⋮ button', async () => {
    await renderDashboard();

    const main = screen.getByRole('button', { name: /Copy the code for GitHub/ });
    expect(main.classList).toContain('row-tint');
    const actions = screen.getByRole('button', { name: 'More actions for GitHub (alice)' });
    expect(main.closest('.relative.isolate')?.contains(actions)).toBe(true);
    expect(main.classList).not.toContain('active:bg-bg-pressed');
  });

  it('counts the entries and the groups, empty ones too', async () => {
    mockGrouped();
    await renderDashboard();

    expect(screen.getByText('2 entries, 2 groups')).toBeTruthy();
  });

  it('offers to leave a group only to an account in one', async () => {
    mockGrouped();
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for GitHub (alice)' }));

    const sheet = await screen.findByRole('dialog', { name: 'GitHub (alice)' });
    expect(within(sheet).getByRole('button', { name: 'Move to group' })).toBeTruthy();
    expect(within(sheet).queryByRole('button', { name: 'Leave group' })).toBeNull();
  });

  it('leaves the group from the actions sheet', async () => {
    mockGrouped();
    render(() => <GlobalToaster />);
    await renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for AWS (root)' }));
    const aws = await screen.findByRole('dialog', { name: 'AWS (root)' });
    fireEvent.click(within(aws).getByRole('button', { name: 'Leave group' }));

    expect(await screen.findByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(undoToast()).toBeTruthy();
    expect(called('move_entries')).toEqual([{ entryIds: ['aws'], groupId: null }]);
  });

  it('opens the group picker on a swipe to the right, and copies nothing', async () => {
    mockGrouped();
    await renderDashboard();

    // From the ⋮ button too, whose sheet stays closed.
    swipe(screen.getByRole('button', { name: 'More actions for AWS (root)' }), 200, 350);

    expect(await screen.findByRole('dialog', { name: 'Move AWS (root) to a group' })).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(called('move_entries')).toEqual([]);
    expect(called('get_current_code')).not.toContainEqual({ entryId: 'aws' });
  });

  it('says why an account could not go back to its group', async () => {
    mockGrouped((groupId) => {
      if (groupId === 'work') throw appError('GroupNotFound', 'The group no longer exists.');
    });
    render(() => <GlobalToaster />);
    await renderDashboard();

    swipe(awsRow(), 400, 250);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('The group no longer exists.')).toBeTruthy();
  });

  it('withdraws Undo once the account has moved to another group', async () => {
    mockGrouped();
    render(() => <GlobalToaster />);
    await renderDashboard();

    swipe(awsRow(), 400, 250);
    await screen.findByRole('button', { name: 'Undo' });
    swipe(awsRow(), 200, 350);
    fireEvent.click(await screen.findByRole('button', { name: 'Home' }));

    await waitFor(() => expect(undoToast().dataset.state).toBe('closed'));
  });

  it('withdraws Undo once the account is deleted', async () => {
    mockGrouped();
    render(() => <GlobalToaster />);
    await renderDashboard();

    swipe(awsRow(), 400, 250);
    await screen.findByRole('button', { name: 'Undo' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions for AWS (root)' }));
    const sheet = await screen.findByRole('dialog', { name: 'AWS (root)' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('button', { name: 'Delete AWS?' });
    expect(undoToast().dataset.state).toBe('open');
    fireEvent.click(confirm);

    await waitFor(() => expect(undoToast().dataset.state).toBe('closed'));
  });

  it('adds accounts from a group heading, an empty one too, which withdraws their Undo', async () => {
    mockGrouped();
    render(() => <GlobalToaster />);
    await renderDashboard();
    const addToWork = screen.getByRole('button', { name: 'Add accounts to Work' });
    expect(addToWork.classList).toContain('size-12');
    swipe(awsRow(), 400, 250);
    await screen.findByRole('button', { name: 'Undo' });

    const addToHome = () => screen.getByRole('button', { name: 'Add accounts to Home' });
    addToHome().focus();
    fireEvent.click(addToHome());
    const dialog = await screen.findByRole('dialog', { name: 'Add accounts to Home' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'AWS (root)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1 account' }));

    await waitFor(() => expect(undoToast().dataset.state).toBe('closed'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(screen.getByRole('list', { name: 'Home' })).getByText('AWS')).toBeTruthy();
    expect(called('move_entries')).toContainEqual({ entryIds: ['aws'], groupId: 'home' });
    await waitFor(() => expect(document.activeElement).toBe(addToHome()));
  });

  it('offers one Undo at a time, for the latest account', async () => {
    const groupOf: Record<string, string | null> = { gh: 'work', aws: 'work' };
    calls = mockCommands({
      list_entries: () => entries.map((entry) => ({ ...entry, groupId: groupOf[entry.id] })),
      list_groups: () => [{ id: 'work', name: 'Work', folded: false }],
      get_current_code: () => codes.gh,
      move_entries: (args) => {
        const { entryIds, groupId } = args as { entryIds: string[]; groupId: string | null };
        for (const id of entryIds) groupOf[id] = groupId;
        return null;
      },
    });
    render(() => <GlobalToaster />);
    await renderDashboard();
    const githubToast = () =>
      screen.findByRole('status', { name: 'GitHub', description: 'alice left Work' });

    swipe(awsRow(), 400, 250);
    await screen.findByRole('button', { name: 'Undo' });
    swipe(screen.getByRole('button', { name: /Copy the code for GitHub/ }), 400, 250);

    const latest = await githubToast();
    await waitFor(() => expect(undoToast().dataset.state).toBe('closed'));
    expect(latest.dataset.state).toBe('open');
    fireEvent.click(within(latest).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(groupOf).toEqual({ gh: 'work', aws: null }));
  });

  it('offers a new Undo for an account that leaves again', async () => {
    mockGrouped();
    render(() => <GlobalToaster />);
    await renderDashboard();

    swipe(awsRow(), 400, 250);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await screen.findByRole('list', { name: 'Work' });
    const first = undoToast();
    // While the first toast is still leaving.
    swipe(awsRow(), 400, 250);

    await waitFor(() => {
      const states = screen
        .getAllByRole('status', { name: 'AWS', description: 'root left Work' })
        .filter((toast) => toast !== first)
        .map((toast) => toast.dataset.state);
      expect(states).toEqual(['open']);
    });
  });

  it('leaves no Undo on the unlock screen', async () => {
    mockGrouped();
    render(() => <GlobalToaster />);
    const leave = await renderDashboard();

    swipe(awsRow(), 400, 250);
    await screen.findByRole('button', { name: 'Undo' });
    leave();
    await waitFor(() => expect(undoToast().dataset.state).toBe('closed'));
  });

  it('offers no Undo for a move that ends after the vault locked', async () => {
    const moved = deferred<null>();
    mockGrouped(() => moved.promise);
    const create = vi.spyOn(toaster, 'create');
    onTestFinished(() => create.mockRestore());
    const leave = await renderDashboard();

    swipe(awsRow(), 400, 250);
    leave();
    moved.resolve(null);
    // A task: by then, all that waited for the move and the refresh has run.
    await new Promise((resolve) => setTimeout(resolve));

    expect(called('list_entries')).toHaveLength(2);

    expect(create).not.toHaveBeenCalled();
  });
});
