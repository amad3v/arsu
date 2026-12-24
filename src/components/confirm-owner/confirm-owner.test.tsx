import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { describe, expect, it, vi } from 'vitest';

import { appError, mockCommands } from '@cpt/testing/ipc';

import { ConfirmOwner } from '.';

import type { AppErrorKind } from '@app-types/api';

// The touch interface (Android), where biometric unlock lives.
vi.mock('@cpt/touch-ui', () => ({ isTouchUi: () => true }));

/** The form with biometric unlock on, whose check is refused with `kind`. */
async function confirmRefused(kind: AppErrorKind) {
  mockCommands({
    biometric_status: () => ({ supported: true, available: true, reason: null, enabled: true }),
  });
  const onBiometric = vi.fn(() => Promise.reject(appError(kind)));
  const onPassword = vi.fn(() => Promise.resolve());
  const onBusyChange = vi.fn();
  render(() => (
    <ConfirmOwner
      label={'Delete'}
      passwordDescription={'Needed to delete.'}
      onPassword={onPassword}
      onBiometric={onBiometric}
      onBusyChange={onBusyChange}
    />
  ));
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(onBusyChange.mock.calls).toEqual([[true], [false]]));
  return { onBiometric, onPassword };
}

describe('ConfirmOwner', () => {
  it('asks for the password, and says why, after too many biometric attempts', async () => {
    const { onPassword } = await confirmRefused('BiometricLockout');

    expect(screen.getByRole('alert').textContent).toBe('Too many attempts. Use your password.');
    const field = screen.getByLabelText('Master password', { selector: 'input' });
    await waitFor(() => expect(document.activeElement).toBe(field));
    fireEvent.input(field, { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onPassword).toHaveBeenCalledExactlyOnceWith('pw'));
  });

  it('stays on the fingerprint or face after a cancel, with no error', async () => {
    const { onBiometric, onPassword } = await confirmRefused('BiometricCancelled');

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByLabelText('Master password')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onBiometric).toHaveBeenCalledTimes(2);
    expect(onPassword).not.toHaveBeenCalled();
  });
});
