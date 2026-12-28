import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UnlockScreen } from '@cpt/auth-screens';
import { ConfirmOwner } from '@cpt/confirm-owner';
import { appError, mockCommands } from '@cpt/testing/ipc';

const field = () => screen.getByLabelText<HTMLInputElement>('Master password');
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

function submit(password: string, label: string) {
  fireEvent.input(field(), { target: { value: password } });
  fireEvent.click(button(label));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the wait after too many wrong passwords', () => {
  it('disables the unlock button, counts down and gives it back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let left = 0;
    const calls = mockCommands({
      password_wait: () => left,
      unlock_vault: () => {
        left = 62;
        throw appError('WrongPassword');
      },
    });
    render(() => <UnlockScreen onDone={() => undefined} />);
    submit('wrong', 'Unlock');

    await waitFor(() => expect(button('Try again in 1:02').disabled).toBe(true));
    expect(screen.getByText('Too many wrong passwords. Wait before you try again.')).toBeTruthy();
    const form = field().closest('form');
    if (form) fireEvent.submit(form);
    expect(calls.filter(({ cmd }) => cmd === 'unlock_vault')).toHaveLength(1);

    left = 5;
    await vi.advanceTimersByTimeAsync(1000);
    expect(button('Try again in 0:05').disabled).toBe(true);

    left = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(button('Unlock').disabled).toBe(false);
  });

  it('is shown as soon as the app opens again', async () => {
    mockCommands({ password_wait: () => 1800 });
    render(() => <UnlockScreen onDone={() => undefined} />);

    await waitFor(() => expect(button('Try again in 30:00').disabled).toBe(true));
  });

  it('is shown, not as an error of its own, where an action asks for the password', async () => {
    mockCommands({ password_wait: () => 300 });
    render(() => (
      <ConfirmOwner
        label={'Delete'}
        passwordDescription={'Needed to delete.'}
        onPassword={() => Promise.reject(appError('TooManyAttempts'))}
        onBiometric={() => Promise.resolve()}
      />
    ));
    submit('right', 'Delete');

    await waitFor(() => expect(button('Try again in 5:00').disabled).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
