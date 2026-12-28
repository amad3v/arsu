import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { appError, deferred, mockCommands } from '@cpt/testing/ipc';
import { GlobalToaster, toaster } from '@cpt/toaster';

import { ChangePassword } from '.';

import type { CommandHandler } from '@cpt/testing/ipc';

const touch = vi.hoisted(() => ({ on: false }));
vi.mock('@cpt/touch-ui', () => ({ isTouchUi: () => touch.on }));

const NEW = 'velvet cactus orbit';
const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

function type(label: string, value: string) {
  fireEvent.input(input(label), { target: { value } });
}

function open(change: CommandHandler, others: Partial<Record<string, CommandHandler>> = {}) {
  const calls = mockCommands({ change_master_password: change, ...others });
  const [isOpen, setOpen] = createSignal(true);
  const onChanged = vi.fn(() => setOpen(false));
  const onClose = vi.fn(() => setOpen(false));
  render(() => (
    <>
      <ChangePassword open={isOpen()} onClose={onClose} onChanged={onChanged} />
      <GlobalToaster />
    </>
  ));
  const changes = () => calls.filter(({ cmd }) => cmd === 'change_master_password');
  return { changes, onChanged, onClose };
}

function fill(current = 'old password') {
  type('Current password', current);
  type('New password', NEW);
  type('Confirm new password', NEW);
}

afterEach(() => {
  touch.on = false;
  toaster.dismiss();
});

describe('ChangePassword', () => {
  it('needs the current password, and the new one twice', async () => {
    const { changes, onChanged } = open(() => null);
    expect(button('Change password').disabled).toBe(true);

    fill();
    type('Confirm new password', 'something else');
    expect(button('Change password').disabled).toBe(true);
    type('Confirm new password', NEW);
    type('Current password', '');
    expect(button('Change password').disabled).toBe(true);

    type('Current password', 'old password');
    fireEvent.click(button('Change password'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(changes()).toEqual([
      {
        cmd: 'change_master_password',
        args: { currentPassword: 'old password', newPassword: NEW },
      },
    ]);
    expect(await screen.findByText('Master password changed')).toBeTruthy();
  });

  it('says on its field which password is refused, and why', async () => {
    let refusal = appError('WrongPassword');
    const { onChanged } = open(() => {
      throw refusal;
    });
    fill();
    fireEvent.click(button('Change password'));
    expect(await screen.findByText('Incorrect password.')).toBeTruthy();
    expect(document.activeElement).toBe(input('Current password'));

    refusal = appError('WeakPassword', 'Repeats are easy to guess.');
    fireEvent.click(button('Change password'));
    expect(await screen.findByText('Repeats are easy to guess.')).toBeTruthy();
    expect(screen.queryByText('Incorrect password.')).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('waits after too many wrong passwords', async () => {
    open(
      () => {
        throw appError('TooManyAttempts');
      },
      { password_wait: () => 300 },
    );
    fill();
    fireEvent.click(button('Change password'));
    await waitFor(() => expect(button('Try again in 5:00').disabled).toBe(true));
  });

  it('neither closes nor changes twice while it changes', async () => {
    const running = deferred<null>();
    const { changes, onChanged, onClose } = open(() => running.promise);
    fill();
    fireEvent.click(button('Change password'));
    expect(button('Changing password…').disabled).toBe(true);
    fireEvent.keyDown(input('Current password'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    running.resolve(null);
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(changes()).toHaveLength(1);
  });

  it('is done, with a warning, when an old backup is left', async () => {
    const { onChanged } = open(() => {
      throw appError('OldBackupLeft', 'delete /data/vault.bak.1 yourself');
    });
    fill();
    fireEvent.click(button('Change password'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(await screen.findByText('delete /data/vault.bak.1 yourself')).toBeTruthy();
  });

  it('says that biometric unlock goes off, only if it is on', async () => {
    touch.on = true;
    let enabled = true;
    const biometric_status = () => ({ supported: true, available: true, reason: null, enabled });
    open(() => null, { biometric_status });
    expect(await screen.findByText(/Biometric unlock is turned off/)).toBeTruthy();
    fill();
    enabled = false;
    fireEvent.click(button('Change password'));
    expect(await screen.findByText(/Turn it on again in Settings/)).toBeTruthy();
  });
});
