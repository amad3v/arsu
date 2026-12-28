import { createSignal, onMount, Show } from 'solid-js';

import { changeMasterPassword } from '@api';
import { errorMessage, isAppError } from '@api/lib';
import { checkNewPassword } from '@api/password-policy';
import { readBiometricStatus } from '@cpt/biometric';
import { createDialogOpening } from '@cpt/dialog-subject';
import { Modal } from '@cpt/modal';
import { NewPasswordFields } from '@cpt/new-password-fields';
import { PasswordField } from '@cpt/password-field';
import { createPasswordWait } from '@cpt/password-wait';
import { toaster } from '@cpt/toaster';

import type { Component } from 'solid-js';

export interface ChangePasswordProps {
  open: boolean;
  onClose: () => void;
  /** The password is changed, and biometric unlock off: close the dialog. */
  onChanged: () => void;
  finalFocusEl?: () => HTMLElement | null;
}

/** Changes the master password. It cannot be closed while it does. */
export const ChangePassword: Component<ChangePasswordProps> = (props) => {
  const opening = createDialogOpening(() => (props.open ? true : null));
  const [input, setInput] = createSignal<HTMLInputElement>();

  return (
    <Modal
      open={props.open}
      title={'Change master password'}
      description={'For this device only: your other devices keep their own.'}
      onClose={() => {
        if (opening()?.busy() !== true) props.onClose();
      }}
      initialFocusEl={() => input() ?? null}
      finalFocusEl={props.finalFocusEl}
    >
      <Show when={opening()} keyed>
        {({ busy, setBusy }) => (
          <ChangeForm
            busy={busy()}
            onBusyChange={setBusy}
            onChanged={() => props.onChanged()}
            passwordRef={setInput}
          />
        )}
      </Show>
    </Modal>
  );
};

interface ChangeFormProps {
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onChanged: () => void;
  passwordRef: (element: HTMLInputElement) => void;
}

/** The dialog's content: new with each opening, and the passwords gone with it. */
const ChangeForm: Component<ChangeFormProps> = (props) => {
  const [current, setCurrent] = createSignal('');
  const [currentError, setCurrentError] = createSignal<string | null>(null);
  const [password, setPassword] = createSignal('');
  const [confirmation, setConfirmation] = createSignal('');
  const [passwordError, setPasswordError] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [biometricsOn, setBiometricsOn] = createSignal(false);
  const wait = createPasswordWait();
  let currentInput: HTMLInputElement | undefined;

  onMount(() => {
    void readBiometricStatus().then((status) => setBiometricsOn(status.enabled));
  });

  const ready = () =>
    current() !== '' && checkNewPassword(password(), confirmation()).valid && !wait.waiting();

  function changed() {
    toaster.create({
      type: 'success',
      title: 'Master password changed',
      description: biometricsOn()
        ? 'Biometric unlock is off. Turn it on again in Settings.'
        : undefined,
    });
    // Busy stays on while the dialog slides away, so it can't change twice.
    props.onChanged();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (props.busy || !ready()) return;
    props.onBusyChange(true);
    setCurrentError(null);
    setPasswordError(null);
    setError(null);
    try {
      await changeMasterPassword(current(), password());
      changed();
    } catch (err) {
      if (isAppError(err, 'OldBackupLeft')) {
        changed();
        toaster.create({
          type: 'error',
          title: 'An old backup is left',
          description: errorMessage(err),
        });
        return;
      }
      props.onBusyChange(false);
      if (wait.onFailure(err)) return;
      if (isAppError(err, 'WrongPassword')) {
        setCurrentError('Incorrect password.');
        currentInput?.focus();
        currentInput?.select();
      } else if (isAppError(err, 'WeakPassword')) {
        setPasswordError(errorMessage(err));
      } else {
        setError(errorMessage(err));
      }
    }
  }

  return (
    <form
      class={'space-y-4'}
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <PasswordField
        ref={(element) => {
          currentInput = element;
          props.passwordRef(element);
        }}
        label={'Current password'}
        value={current()}
        onValueChange={(value) => {
          setCurrent(value);
          setCurrentError(null);
        }}
        error={wait.message() ?? currentError()}
        autocomplete={'current-password'}
        capsLockHint
        required
      />
      <NewPasswordFields
        label={'New password'}
        confirmLabel={'Confirm new password'}
        password={password()}
        confirmation={confirmation()}
        onPasswordChange={(value) => {
          setPassword(value);
          setPasswordError(null);
        }}
        onConfirmationChange={setConfirmation}
        error={passwordError()}
      />

      <p class={'subtle'}>
        {
          "If you forget the new password, there is no way to recover your accounts. The vault's automatic backups on this device are deleted, as the old password would still open them."
        }
        <Show when={biometricsOn()}>
          {' Biometric unlock is turned off: turn it on again afterwards.'}
        </Show>
      </p>

      <Show when={error()}>
        {(message) => (
          <p class={'error'} role={'alert'}>
            {message()}
          </p>
        )}
      </Show>

      <button class={'btn-primary w-full'} disabled={props.busy || !ready()} type={'submit'}>
        {props.busy ? 'Changing password…' : wait.buttonLabel('Change password')}
      </button>
    </form>
  );
};
