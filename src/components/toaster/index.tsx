import { createToaster, Toast, Toaster } from '@ark-ui/solid/toast';
import { Show } from 'solid-js';

import { isTouchUi } from '@cpt/touch-ui';

import { toastIcon } from './icons';

import './toaster.css';

import type { Component } from 'solid-js';

/** Read once: a phone doesn't change interface. */
const TOUCH_UI = isTouchUi();

/**
 * Create toasts with `toaster.create({ type, title, description, action })`.
 * Each must expire: the phone's have no close button.
 */
export const toaster = createToaster({
  placement: TOUCH_UI ? 'bottom' : 'bottom-end',
  // The phone's + button ends 5rem above the bottom edge: toasts stay clear of it.
  offsets: TOUCH_UI ? { left: '1rem', right: '1rem', top: '1rem', bottom: '6rem' } : '1rem',
  // Stacked, each toast above the previous one, so none hides another.
  overlap: false,
  gap: 12,
  // Long enough for the exit transition in toaster.css to finish.
  removeDelay: 250,
});

export const GlobalToaster: Component = () => (
  <Toaster toaster={toaster}>
    {(toast) => (
      <Show when={TOUCH_UI} fallback={<DesktopToast toast={toast()} />}>
        <Snackbar toast={toast()} />
      </Show>
    )}
  </Toaster>
);

interface ToastProps {
  toast: Toast.Options;
}

const DesktopToast: Component<ToastProps> = (props) => (
  <Toast.Root
    class={
      'toast text-text p-4 pr-3 border border-border rounded-lg bg-bg-card flex gap-3 max-w-[calc(100vw-2rem)] w-80 shadow-lg items-start focus-visible:outline-none data-[type=error]:border-error-border data-[type=success]:border-success-border focus-visible:ring-2 focus-visible:ring-primary'
    }
  >
    <i class={`${toastIcon(props.toast.type)} mt-0.5 shrink-0 size-5`} aria-hidden={'true'} />

    <div class={'flex-1 min-w-0'}>
      <Toast.Title class={'font-semibold'}>{props.toast.title}</Toast.Title>
      <Show when={props.toast.description}>
        {(description) => (
          <Toast.Description class={'text-sm text-text-muted mt-1'}>
            {description()}
          </Toast.Description>
        )}
      </Show>
      <Show when={props.toast.action}>
        {(action) => (
          <Toast.ActionTrigger
            class={'text-sm btn-ghost text-info-text font-medium px-2 min-h-12 -mb-2 -ml-2'}
          >
            {action().label}
          </Toast.ActionTrigger>
        )}
      </Show>
    </div>

    <Toast.CloseTrigger
      aria-label={'Dismiss notification'}
      class={'text-text-muted p-0.5 rounded flex shrink-0 transition-colors hover:text-text'}
    >
      <i class={'i-ph-x size-4'} aria-hidden={'true'} />
    </Toast.CloseTrigger>
  </Toast.Root>
);

/** The phone's toast, as Android's own: a bar in inverse colours, its action beside the text. */
const Snackbar: Component<ToastProps> = (props) => (
  <Toast.Root
    class={
      'toast snackbar text-snackbar-text pl-4 pr-2 rounded-lg bg-snackbar flex gap-2 min-h-12 w-full shadow-lg items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
    }
  >
    <div class={'text-sm py-3 pr-2 flex-1 min-w-0 break-words'}>
      <Toast.Title class={'font-medium'}>{props.toast.title}</Toast.Title>
      <Show when={props.toast.description}>
        {(description) => <Toast.Description class={'mt-1'}>{description()}</Toast.Description>}
      </Show>
    </div>
    <Show when={props.toast.action}>
      {(action) => (
        <Toast.ActionTrigger
          class={
            'text-sm text-snackbar-action font-semibold px-3 pressable rounded-md shrink-0 min-h-12 active:underline focus-visible:underline'
          }
        >
          {action().label}
        </Toast.ActionTrigger>
      )}
    </Show>
  </Toast.Root>
);
