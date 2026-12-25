import type { Component } from 'solid-js';

/** A switch's look only: the row around it is the control, with `role="switch"`. */
export const Switch: Component<{ on: boolean }> = (props) => (
  <span
    aria-hidden={'true'}
    class={'p-0.5 rounded-full flex shrink-0 h-7 w-12 transition-colors items-center'}
    classList={{ 'bg-primary': props.on, 'bg-border-strong': !props.on }}
  >
    <span
      class={'rounded-full bg-white size-6 shadow-sm transition-transform'}
      classList={{ 'translate-x-5': props.on }}
    />
  </span>
);
