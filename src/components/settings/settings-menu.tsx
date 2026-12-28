import { Menu } from '@ark-ui/solid/menu';
import { createSignal, For, Show } from 'solid-js';

import { AUTO_LOCK_MINUTES } from '@api/settings';
import { AboutDialog } from '@cpt/about-dialog';
import { APP_NAME } from '@cpt/app-name';
import { ChangePassword } from '@cpt/change-password';
import { MenuPanel, MenuRadioOption } from '@cpt/menu';
import { themeIcon, themeLabel } from '@cpt/theme-toggle/data';

import {
  clipboardClearChoices,
  minutesLabel,
  parseAutoLockMinutes,
  parseClipboardClearSeconds,
  secondsLabel,
} from './options';
import { isTheme, THEMES } from './theme';
import { useSettings } from './use-settings';

import type { Component, JSX } from 'solid-js';

/**
 * The header's settings menu: one entry per setting, each opening a submenu
 * of its values (the vault's behaviour, then the look), then the About
 * dialog.
 */
export const SettingsMenu: Component<{ onGroups?: () => void; onDuplicates?: () => void }> = (
  props,
) => {
  const settings = useSettings();
  const [aboutOpen, setAboutOpen] = createSignal(false);
  const [passwordOpen, setPasswordOpen] = createSignal(false);
  let trigger: HTMLButtonElement | undefined;

  return (
    <>
      <Menu.Root lazyMount unmountOnExit positioning={{ placement: 'bottom-end' }}>
        <Menu.Trigger
          ref={(element) => {
            trigger = element;
          }}
          class={'btn'}
          aria-label={'Settings'}
        >
          <i class={'i-ph-gear-six size-5'} aria-hidden={'true'} />
        </Menu.Trigger>

        <MenuPanel>
          <ChoiceSubmenu
            label={'Lock when idle for'}
            icon={'i-ph-lock-simple'}
            current={settings.values.autoLockMinutes}
            choices={AUTO_LOCK_MINUTES}
            choiceLabel={minutesLabel}
            onChoose={(value) => {
              const minutes = parseAutoLockMinutes(value);
              if (minutes !== null) void settings.update({ autoLockMinutes: minutes });
            }}
          />
          <ChoiceSubmenu
            label={'Clear copied codes after'}
            icon={'i-ph-timer'}
            current={settings.values.clipboardClearSeconds}
            choices={clipboardClearChoices(settings.values.clipboardClearSeconds)}
            choiceLabel={secondsLabel}
            onChoose={(value) => {
              const seconds = parseClipboardClearSeconds(value);
              if (seconds !== null) void settings.update({ clipboardClearSeconds: seconds });
            }}
          />

          <Menu.Item
            value={'change-password'}
            class={'menu-item'}
            onSelect={() => setPasswordOpen(true)}
          >
            <i class={'i-ph-key text-text-muted size-4'} aria-hidden={'true'} />
            {'Change master password…'}
          </Menu.Item>

          <Show when={props.onGroups}>
            {(onGroups) => (
              <Menu.Item value={'groups'} class={'menu-item'} onSelect={() => onGroups()()}>
                <i class={'i-ph-folders text-text-muted size-4'} aria-hidden={'true'} />
                {'Groups…'}
              </Menu.Item>
            )}
          </Show>
          <Show when={props.onDuplicates}>
            {(onDuplicates) => (
              <Menu.Item value={'duplicates'} class={'menu-item'} onSelect={() => onDuplicates()()}>
                <i class={'i-ph-copy-simple text-text-muted size-4'} aria-hidden={'true'} />
                {'Find duplicates…'}
              </Menu.Item>
            )}
          </Show>

          <Menu.Separator class={'menu-separator'} />

          <ChoiceSubmenu
            label={'Select theme'}
            icon={'i-ph-palette'}
            current={settings.values.theme}
            choices={THEMES}
            choiceLabel={(theme) => themeLabel[theme]}
            choiceIcon={(theme) => themeIcon[theme]}
            onChoose={(value) => {
              if (isTheme(value)) void settings.update({ theme: value });
            }}
          />

          <Menu.Separator class={'menu-separator'} />

          <Menu.Item value={'about'} class={'menu-item'} onSelect={() => setAboutOpen(true)}>
            <i class={'i-ph-info text-text-muted size-4'} aria-hidden={'true'} />
            {`About ${APP_NAME}`}
          </Menu.Item>
        </MenuPanel>
      </Menu.Root>

      <ChangePassword
        open={passwordOpen()}
        onClose={() => setPasswordOpen(false)}
        onChanged={() => setPasswordOpen(false)}
        finalFocusEl={() => trigger ?? null}
      />
      <AboutDialog
        open={aboutOpen()}
        onClose={() => setAboutOpen(false)}
        finalFocusEl={() => trigger ?? null}
      />
    </>
  );
};

interface ChoiceSubmenuProps<T extends string | number> {
  label: string;
  /** A decorative icon class before the label, as every entry of the menu has. */
  icon: string;
  current: T;
  choices: readonly T[];
  choiceLabel: (value: T) => string;
  /** A decorative icon class before each value's label, if the values have one. */
  choiceIcon?: (value: T) => string;
  /** The chosen value, as the menu hands it back: a string. */
  onChoose: (value: string) => void;
}

/**
 * A menu entry naming a setting and its current value, opening a submenu of
 * the values to pick from. Each submenu is its own menu, so its items'
 * highlight is its own: the values alone (10, 15, 30…) repeat across settings,
 * and items sharing a value in one menu were highlighted together.
 */
function ChoiceSubmenu<T extends string | number>(props: ChoiceSubmenuProps<T>): JSX.Element {
  return (
    <Menu.Root lazyMount unmountOnExit>
      <Menu.TriggerItem class={'menu-item'}>
        <i class={`${props.icon} text-text-muted size-4`} aria-hidden={'true'} />
        <span class={'flex-1'}>{props.label}</span>
        <span class={'text-xs text-text-muted'}>{props.choiceLabel(props.current)}</span>
        <i class={'i-ph-caret-right text-text-muted size-4'} aria-hidden={'true'} />
      </Menu.TriggerItem>

      <MenuPanel>
        <Menu.RadioItemGroup
          value={String(props.current)}
          onValueChange={(details) => props.onChoose(details.value)}
        >
          <For each={props.choices}>
            {(value) => (
              <MenuRadioOption
                value={String(value)}
                label={props.choiceLabel(value)}
                icon={props.choiceIcon?.(value)}
              />
            )}
          </For>
        </Menu.RadioItemGroup>
      </MenuPanel>
    </Menu.Root>
  );
}
