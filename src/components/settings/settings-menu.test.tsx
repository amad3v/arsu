import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it } from 'vitest';

import { stubPrefersDark } from '@cpt/testing/color-scheme';
import { mockCommands } from '@cpt/testing/ipc';

import { SettingsMenu } from './settings-menu';

import type { Settings } from '@app-types/api';
import type { CommandCall } from '@cpt/testing/ipc';

const saved: Settings = {
  theme: 'system',
  autoLockMinutes: 10,
  clipboardClearSeconds: 10,
  oneGroupOpen: false,
};

let calls: CommandCall[];

beforeEach(() => {
  stubPrefersDark(false);
  calls = mockCommands({
    get_settings: () => saved,
    update_settings: () => saved,
  });
});

async function openSettings() {
  render(() => <SettingsMenu />);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  return screen.findByRole('menu');
}

describe('SettingsMenu', () => {
  it('lists one entry per setting, each with its current value, then About', async () => {
    const menu = await openSettings();

    await screen.findAllByRole('menuitem');
    // The vault's behaviour, the look, then About, each group set apart.
    const rows = menu.querySelectorAll('[role="menuitem"], [role="separator"]');
    expect([...rows].map((row) => row.textContent || row.getAttribute('role'))).toEqual([
      'Lock when idle for10 minutes',
      'Clear copied codes after10 seconds',
      'Change master password…',
      'separator',
      'Select themeSystem',
      'separator',
      'About Arsu',
    ]);
    // The values are in the submenus, not listed flat in the one menu.
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0);
  });

  it('changes the master password', async () => {
    const menu = await openSettings();
    // The keyboard, as jsdom has no pointer to highlight an item with.
    const item = await screen.findByRole('menuitem', { name: 'Change master password…' });
    await waitFor(() => {
      if (item.dataset.highlighted === undefined) fireEvent.keyDown(menu, { key: 'ArrowDown' });
      expect(item.dataset.highlighted).toBeDefined();
    });
    fireEvent.keyDown(menu, { key: 'Enter' });
    expect(await screen.findByLabelText('Current password', { selector: 'input' })).toBeTruthy();
  });

  it('opens a submenu of values, highlighting only the item under the pointer', async () => {
    await openSettings();

    fireEvent.click(await screen.findByRole('menuitem', { name: /Lock when idle for/ }));
    const tenMinutes = await screen.findByRole('menuitemradio', { name: '10 minutes' });
    expect(screen.queryByRole('menuitemradio', { name: '10 seconds' })).toBeNull();

    fireEvent.pointerMove(tenMinutes, { pointerType: 'mouse' });
    // The parent entry stays highlighted while its submenu is open, as in a native menu.
    await waitFor(() => {
      const highlighted = document.querySelectorAll('[role="menuitemradio"][data-highlighted]');
      expect([...highlighted].map((item) => item.textContent)).toEqual(['10 minutes']);
    });

    fireEvent.click(screen.getByRole('menuitemradio', { name: '15 minutes' }));
    await waitFor(() => {
      expect(calls.filter((call) => call.cmd === 'update_settings').map((c) => c.args)).toEqual([
        { update: { autoLockMinutes: 15 } },
      ]);
    });
  });

  it('chooses the theme in its submenu, each choice with its icon', async () => {
    await openSettings();

    fireEvent.click(await screen.findByRole('menuitem', { name: /Select theme/ }));
    const choices = await screen.findAllByRole('menuitemradio');
    expect(choices.map((choice) => choice.textContent)).toEqual(['Light', 'Dark', 'System']);
    const icons = ['i-ph-sun', 'i-ph-moon', 'i-ph-monitor'];
    choices.forEach((choice, index) => {
      expect(choice.querySelector(`i.${icons[index]}`)).not.toBeNull();
    });
    expect(screen.getByRole('menuitemradio', { name: 'System' }).getAttribute('aria-checked')).toBe(
      'true',
    );

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    await waitFor(() => {
      expect(calls.filter((call) => call.cmd === 'update_settings').map((c) => c.args)).toEqual([
        { update: { theme: 'dark' } },
      ]);
    });
  });
});
