import { ChangeDetectionStrategy, Component } from '@angular/core';
import { SettingChoiceComponent } from './setting-controls';

@Component({
  selector: 'app-appearance-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SettingChoiceComponent],
  styleUrls: ['./settings-rows.scss'],
  template: `
    <app-setting-choice key="theme" label="Theme" [options]="themes"
      help="System follows this device. The choice applies in every browser you're signed in to." />
  `,
})
export class AppearanceSettingsComponent {
  readonly themes = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];
}
