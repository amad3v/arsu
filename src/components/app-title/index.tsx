import { Show } from 'solid-js';

import { APP_NAME } from '@cpt/app-name';

import appIcon from '../../assets/app-icon.svg';

import type { Component } from 'solid-js';

export { listSummary } from './summary';

export interface AppTitleProps {
  /** What the list holds (see `listSummary`), once it is loaded. */
  summary: string | null;
  /** Classes placing the title in its header. */
  class?: string;
}

/**
 * What heads both interfaces' entry list: the app's logo (the icon the user
 * knows from the home screen or the launcher), its name, and what the list
 * holds: beside the name, or under it on a phone too narrow for both.
 */
export const AppTitle: Component<AppTitleProps> = (props) => (
  <div class={`flex gap-2.5 min-w-0 items-center ${props.class ?? ''}`}>
    <img src={appIcon} alt={''} class={'shrink-0 size-8'} />
    <div class={'flex flex-wrap gap-x-2 min-w-0 items-baseline'}>
      <h1 class={'text-lg leading-tight font-semibold'}>{APP_NAME}</h1>
      <Show when={props.summary}>{(summary) => <p class={'subtle leading-4'}>{summary()}</p>}</Show>
    </div>
  </div>
);
