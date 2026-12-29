import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Settings } from 'src/app/models/chat.interface';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { ChatService } from '../../services/chat.service';
import { SavedTickComponent, SettingSaver } from './setting-saver';

type KeysOf<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];

/** An on/off setting: a row with its name, what it does, and a switch. */
@Component({
  selector: 'app-setting-switch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, SavedTickComponent],
  styleUrls: ['./settings-rows.scss'],
  template: `
    <div class="row">
      <app-icon [name]="icon()" />
      <div class="text">
        <span class="name" [id]="'set-' + key()">{{ label() }}</span>
        @if (help()) {
          <span class="detail" [id]="'help-' + key()">{{ help() }}</span>
        }
      </div>
      <app-saved-tick [for]="key()" />
      <button type="button" class="switch" role="switch" [attr.aria-checked]="on()"
        [attr.aria-labelledby]="'set-' + key()" [attr.aria-describedby]="help() ? 'help-' + key() : null"
        [attr.aria-busy]="saver.saving() === key()" (click)="toggle()"></button>
    </div>
  `,
})
export class SettingSwitchComponent {
  readonly key = input.required<KeysOf<boolean>>();
  readonly icon = input.required<string>();
  readonly label = input.required<string>();
  readonly help = input('');
  /** Other settings to save along with turning it on. */
  readonly turningOn = input<Partial<Settings>>({});

  private readonly chatService = inject(ChatService);
  readonly saver = inject(SettingSaver);
  readonly on = computed(() => !!this.chatService.settings()?.[this.key()]);

  toggle() {
    // Not `disabled` while saving: that would drop the keyboard focus.
    if (this.saver.saving() !== this.key()) {
      const on = !this.on();
      void this.saver.save({ [this.key()]: on, ...(on && this.turningOn()) });
    }
  }
}

/** A setting with a few named choices: a group of radio buttons. */
@Component({
  selector: 'app-setting-choice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SavedTickComponent],
  styleUrls: ['./settings-rows.scss'],
  styles: `
    fieldset.row { display: block; }
    legend { float: left; padding: 0; font-weight: 600; }
    app-saved-tick { float: right; }
    .detail { clear: both; padding-top: 2px; }
    .options { display: flex; flex-wrap: wrap; gap: 4px 20px; clear: both; padding-top: 6px; }
    label { display: inline-flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
    input { width: 18px; height: 18px; margin: 0; accent-color: var(--accent); }
    @media (max-width: 767px) { label { min-height: 44px; } }
  `,
  template: `
    <fieldset class="row" [attr.aria-describedby]="help() ? 'help-' + key() : null">
      <legend>{{ label() }}</legend>
      <app-saved-tick [for]="key()" />
      @if (help()) {
        <p class="detail" [id]="'help-' + key()">{{ help() }}</p>
      }
      <div class="options">
        @for (option of options(); track option.value) {
          <label>
            <input #radio type="radio" [name]="key()" [value]="option.value" [checked]="value() === option.value"
              (change)="choose(radio)" />
            {{ option.label }}
          </label>
        }
      </div>
    </fieldset>
  `,
})
export class SettingChoiceComponent {
  readonly key = input.required<KeysOf<string>>();
  readonly label = input.required<string>();
  readonly help = input('');
  readonly options = input.required<{ value: string; label: string }[]>();

  private readonly chatService = inject(ChatService);
  private readonly saver = inject(SettingSaver);
  readonly value = computed(() => this.chatService.settings()?.[this.key()]);

  async choose(radio: HTMLInputElement) {
    const group = radio.closest('fieldset')!;
    await this.saver.save({ [this.key()]: radio.value });
    // The browser already moved the dot; if the save was refused, it goes back.
    group.querySelectorAll('input').forEach((input) => (input.checked = input.value === this.value()));
  }
}
