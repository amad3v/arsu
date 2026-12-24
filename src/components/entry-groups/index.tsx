import { Accordion } from '@ark-ui/solid/accordion';
import { createMemo, For, Show } from 'solid-js';

import { createFold } from './create-fold';

import './entry-groups.css';

import type { EntrySections } from './sections';
import type { Group } from '@app-types/api';
import type { HasEntry } from '@cpt/dashboard/entry-search';
import type { Accessor, JSX } from 'solid-js';

export { createEntrySections } from './sections';

export interface EntryGroupsProps<T> {
  view: EntrySections<T>;
  /** One section open at a time, rather than several. */
  oneOpen: boolean;
  /** The rows of a list named `label`. Both are accessors, so that a refresh updates the rows in place. */
  rows: (items: Accessor<readonly T[]>, label: Accessor<string>) => JSX.Element;
  /** Added to each group's heading. */
  headingClass?: string;
  /** A control at the end of a group's heading. */
  action?: (group: Accessor<Group>) => JSX.Element;
}

/**
 * The entry list: the groups that have accounts, each a section that
 * collapses; a plain list of the accounts without a group, which is the whole
 * list when there are no groups; and the empty groups.
 */
export function EntryGroups<T extends HasEntry>(props: EntryGroupsProps<T>): JSX.Element {
  // Keyed by value, a string, so that a refresh, which makes new sections,
  // keeps their rows in place.
  const values = createMemo(() => props.view.sections().map((section) => section.value));
  const find = (value: string) => props.view.sections().find((section) => section.value === value);
  // The sections the last use of a heading opened or closed, which only then
  // is animated: not for a search, a refresh or a new account shown.
  let toggled = new Set<string>();

  function toggle(open: string[]) {
    if (props.view.searching()) return;
    const before = props.view.openValues();
    toggled = new Set(values().filter((value) => before.includes(value) !== open.includes(value)));
    props.view.setOpen(open);
  }

  return (
    <Accordion.Root
      class={'flex flex-col gap-3'}
      value={props.view.openValues()}
      onValueChange={(details) => toggle(details.value)}
      multiple={!props.oneOpen}
      collapsible
    >
      <For each={values()}>
        {(value) => {
          const fold = createFold({
            isOpen: () => props.view.openValues().includes(value),
            animates: () => toggled.delete(value),
          });
          return (
            <Accordion.Item value={value}>
              <div class={'rounded-md flex gap-1 items-center relative isolate'}>
                <h2 class={'flex-1 min-w-0'}>
                  <Accordion.ItemTrigger
                    // A search opens every section, and its results are read by
                    // their headings: those do nothing then, but aren't dimmed.
                    aria-disabled={props.view.searching() ? 'true' : undefined}
                    class={`text-sm font-semibold px-2 py-2 text-left pressable rounded-md row-tint flex gap-2 w-full items-center aria-disabled:opacity-100 active:after:bg-bg-pressed focus-visible:after:bg-bg-hover hover:after:bg-bg-hover ${props.headingClass ?? ''}`}
                  >
                    <Accordion.ItemIndicator class={'entry-group-caret flex'}>
                      <i class={'i-ph-caret-right text-text-muted size-4'} aria-hidden={'true'} />
                    </Accordion.ItemIndicator>
                    <span class={'truncate'}>{find(value)?.group.name}</span>
                    <span class={'text-text-muted font-normal'}>{find(value)?.items.length}</span>
                  </Accordion.ItemTrigger>
                </h2>
                <Show when={find(value)}>{(section) => props.action?.(() => section().group)}</Show>
              </div>
              {/*
              Ark shows and hides the content a moment late, too late to scroll
              to a row just revealed: `hidden` follows the state at once. A
              collapsed section has no rows, as a countdown bar that was hidden
              would start again from where it was when its code was fetched;
              those of one still folding are there to see, not to use.
            */}
              <Accordion.ItemContent hidden={fold.closed()}>
                <div ref={fold.ref} data-fold inert={fold.folding()}>
                  <Show when={!fold.closed()}>
                    <div class={'pt-1'}>
                      {props.rows(
                        () => find(value)?.items ?? [],
                        () => find(value)?.group.name ?? '',
                      )}
                    </div>
                  </Show>
                </div>
              </Accordion.ItemContent>
            </Accordion.Item>
          );
        }}
      </For>

      <Show when={props.view.loose().length > 0}>
        {/* Under a collapsed heading, the plain list would pass for that group's accounts. */}
        <Show when={values().length > 0}>
          <div class={'my-1 bg-border h-px'} data-separator aria-hidden={'true'} />
        </Show>
        {props.rows(
          () => props.view.loose(),
          () => 'Entries',
        )}
      </Show>

      <For each={props.view.emptyGroups()}>
        {(group) => (
          <div class={'flex gap-1 items-center'}>
            {/* Indented past the caret it doesn't have, in line with the other names. */}
            <h2
              class={`text-sm text-text-muted font-semibold py-2 pl-8 pr-2 flex flex-1 gap-2 min-w-0 items-center ${props.headingClass ?? ''}`}
            >
              <span class={'truncate'}>{group.name}</span>
              <span class={'font-normal'}>{'0'}</span>
            </h2>
            {props.action?.(() => group)}
          </div>
        )}
      </For>
    </Accordion.Root>
  );
}
