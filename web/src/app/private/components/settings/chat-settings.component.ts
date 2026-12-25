import { ChangeDetectionStrategy, Component } from '@angular/core';
import { IS_MAC, SHORTCUTS } from '../../helpers/shortcuts';
import { SettingChoiceComponent, SettingSwitchComponent } from './setting-controls';

/** How chats behave, and the keyboard shortcuts (product-spec.md §7, ux-design.md §1.3). */
@Component({
  selector: 'app-chat-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SettingChoiceComponent, SettingSwitchComponent],
  styleUrls: ['./settings-rows.scss'],
  styles: `
    .shortcuts { margin: 0; border-top: 1px solid var(--line); }
    .shortcuts > div {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 10px 0; border-bottom: 1px solid var(--line);
    }
    dt { min-width: 0; }
    dd { display: flex; gap: 4px; flex: none; margin: 0; }
    small { display: block; font-size: 13px; color: var(--text-2); }
    kbd {
      min-width: 26px; padding: 3px 7px; border: 1px solid var(--line-2); border-radius: var(--radius-s);
      background: var(--surface-2); font: 600 13px/1.4 var(--font); text-align: center;
    }
    @media (max-width: 767px) { .keyboard { display: none; } }
  `,
  template: `
    <section aria-labelledby="chats-title">
      <h3 id="chats-title">In chats</h3>
      <div class="rows">
        <app-setting-switch key="enterToSend" icon="send" label="Enter to send" [help]="enterHelp" />
        <app-setting-switch key="keepArchived" icon="archive" label="Keep chats archived"
          help="Archived chats stay archived when a new message arrives." />
        <app-setting-choice key="textSize" label="Text size" [options]="textSizes"
          help="For messages and the box you write them in." />
      </div>
    </section>
    <section class="keyboard" aria-labelledby="keys-title">
      <h3 id="keys-title">Keyboard shortcuts</h3>
      <dl class="shortcuts">
        @for (shortcut of shortcuts; track shortcut.action) {
          <div>
            <dt>{{ shortcut.action }}@if (shortcut.note) {<small>{{ shortcut.note }}</small>}</dt>
            <dd>@for (key of shortcut.keys; track key) {<kbd>{{ key }}</kbd>}</dd>
          </div>
        }
      </dl>
    </section>
  `,
})
export class ChatSettingsComponent {
  readonly textSizes = [
    { value: 'small', label: 'Small' },
    { value: 'default', label: 'Default' },
    { value: 'large', label: 'Large' },
  ];
  readonly shortcuts = SHORTCUTS;
  readonly enterHelp = `When this is off, Enter starts a new line and ${IS_MAC ? '⌘' : 'Ctrl'}+Enter sends.`;
}
