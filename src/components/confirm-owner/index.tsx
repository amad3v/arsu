import { createSignal, onCleanup, onMount, Show, untrack } from 'solid-js';

import { errorMessage, isAppError } from '@api/lib';
import { NO_BIOMETRICS, readBiometricStatus } from '@cpt/biometric';
import { PasswordField } from '@cpt/password-field';
import { createPasswordWait } from '@cpt/password-wait';
import { isTouchUi } from '@cpt/touch-ui';

import type { BiometricStatus } from '@app-types/api';
import type { Accessor, Component } from 'solid-js';

/** Which way in is offered: what a `ConfirmOwner` remembers between checks. */
export interface WayIn {
  /** Whether it is known yet which to offer. */
  statusRead: Accessor<boolean>;
  usePassword: Accessor<boolean>;
  setBiometrics: (status: BiometricStatus) => void;
  /** One way only: once the password is chosen, it stays. */
  choosePassword: () => void;
}

export interface ConfirmOwnerProps {
  /** What confirming does: the button's label. */
  label: string;
  /** The action is destructive: the button says so with its colour. */
  danger?: boolean;
  /** Helper text under the password field. */
  passwordDescription: string;
  /** Does it, with the typed master password. Its rejection is shown here. */
  onPassword: (password: string) => Promise<void>;
  /** Does it, with the fingerprint or face. */
  onBiometric: () => Promise<void>;
  /** Returns whether it dealt with the error, which is then not shown. */
  onError?: (err: unknown) => boolean;
  onBusyChange?: (busy: boolean) => void;
  passwordRef?: (element: HTMLInputElement) => void;
  /**
   * For a caller that takes the form away and brings it back, so that the
   * password, once chosen, stays chosen. The form keeps its own otherwise.
   */
  wayIn?: WayIn;
}

/** Read once: only the touch interface (Android) has biometric unlock. */
const TOUCH_UI = isTouchUi();

/**
 * Which way in the form offers. It reads the biometric status once, for the
 * component that calls this.
 */
export function createWayIn(): WayIn {
  const [biometrics, setBiometrics] = createSignal<BiometricStatus>(NO_BIOMETRICS);
  // The touch interface waits for the status before showing either way in,
  // so that the password field doesn't flash up, keyboard and all.
  const [statusRead, setStatusRead] = createSignal(!TOUCH_UI);
  const [passwordChosen, setPasswordChosen] = createSignal(false);
  let mounted = true;

  onMount(() => {
    if (!TOUCH_UI) return;
    void readBiometricStatus().then((status) => {
      if (!mounted) return;
      setBiometrics(status);
      setStatusRead(true);
    });
  });
  onCleanup(() => {
    mounted = false;
  });

  const usePassword = () => {
    const status = biometrics();
    return !(status.enabled && status.available) || passwordChosen();
  };

  return {
    statusRead,
    usePassword,
    setBiometrics,
    choosePassword: () => setPasswordChosen(true),
  };
}

/**
 * Asks for the master password, or the fingerprint or face when biometric
 * unlock is on, before a sensitive action. The backend checks it; the typed
 * password is dropped with the form.
 */
export const ConfirmOwner: Component<ConfirmOwnerProps> = (props) => {
  const [password, setPassword] = createSignal('');
  const [passwordError, setPasswordError] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const wait = createPasswordWait();
  // Read once: a form keeps the way in it started with.
  const wayIn = untrack(() => props.wayIn) ?? createWayIn();
  let passwordInput: HTMLInputElement | undefined;

  const buttonClass = () => (props.danger === true ? 'btn-danger' : 'btn-primary');

  function choosePassword() {
    wayIn.choosePassword();
    queueMicrotask(() => passwordInput?.focus());
  }

  async function run(
    action: () => Promise<void>,
    onFailure: (err: unknown) => void | Promise<void>,
  ) {
    if (busy()) return;
    setBusy(true);
    props.onBusyChange?.(true);
    setPasswordError(null);
    setError(null);
    try {
      await action();
      setPassword('');
    } catch (err) {
      if (props.onError?.(err) !== true) await onFailure(err);
    } finally {
      setBusy(false);
      props.onBusyChange?.(false);
    }
  }

  async function checkPassword() {
    await props.onPassword(password());
  }

  async function checkBiometric() {
    await props.onBiometric();
  }

  const withPassword = () =>
    run(checkPassword, (err) => {
      if (wait.onFailure(err)) return;
      if (isAppError(err, 'WrongPassword')) {
        setPasswordError('Incorrect password.');
        passwordInput?.focus();
        passwordInput?.select();
      } else {
        setError(errorMessage(err));
      }
    });

  const withBiometric = () =>
    run(checkBiometric, async (err) => {
      if (isAppError(err, 'BiometricCancelled')) return;
      if (isAppError(err, 'BiometricLockout')) {
        setError('Too many attempts. Use your password.');
        choosePassword();
      } else if (
        isAppError(err, 'BiometricInvalidated') ||
        isAppError(err, 'BiometricNotEnabled') ||
        isAppError(err, 'BiometricUnavailable')
      ) {
        wayIn.setBiometrics(await readBiometricStatus());
        choosePassword();
      } else {
        setError(errorMessage(err));
      }
    });

  const errorAlert = () => (
    <Show when={error()}>
      {(message) => (
        <p class={'error'} role={'alert'}>
          {message()}
        </p>
      )}
    </Show>
  );

  return (
    <Show when={wayIn.statusRead()}>
      <Show
        when={wayIn.usePassword()}
        fallback={
          <div class={'space-y-3'}>
            {errorAlert()}
            <button
              type={'button'}
              class={`${buttonClass()} gap-2 w-full`}
              aria-disabled={busy() ? 'true' : undefined}
              onClick={() => void withBiometric()}
            >
              <i class={'i-ph-fingerprint size-5'} aria-hidden={'true'} />
              {busy() ? 'Waiting for biometrics…' : props.label}
            </button>
            <button
              type={'button'}
              class={'text-base btn-ghost min-h-12 w-full'}
              onClick={() => choosePassword()}
            >
              {'Use password instead'}
            </button>
          </div>
        }
      >
        <form
          class={'space-y-4'}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (password() !== '' && !wait.waiting()) void withPassword();
          }}
        >
          <PasswordField
            ref={(element) => {
              passwordInput = element;
              props.passwordRef?.(element);
            }}
            label={'Master password'}
            description={props.passwordDescription}
            value={password()}
            onValueChange={(value) => {
              setPassword(value);
              setPasswordError(null);
            }}
            error={wait.message() ?? passwordError()}
            autocomplete={'current-password'}
            capsLockHint
            required
          />
          {errorAlert()}
          <button
            class={`${buttonClass()} w-full`}
            disabled={busy() || wait.waiting() || password() === ''}
            type={'submit'}
          >
            {busy() ? 'Checking password…' : wait.buttonLabel(props.label)}
          </button>
        </form>
      </Show>
    </Show>
  );
};
