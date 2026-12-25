import { ChangeDetectionStrategy, Component } from '@angular/core';
import { BlockedPeopleComponent } from '../blocked-people/blocked-people.component';
import { SettingChoiceComponent, SettingSwitchComponent } from './setting-controls';

/** Who sees what about you (product-spec.md §5.4), and the people you blocked. */
@Component({
  selector: 'app-privacy-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlockedPeopleComponent, SettingChoiceComponent, SettingSwitchComponent],
  styleUrls: ['./settings-rows.scss'],
  template: `
    <section aria-labelledby="who-title">
      <h3 id="who-title">Who can see and add you</h3>
      <div class="rows">
        <app-setting-choice key="lastSeenVisibility" label="Last seen and online" [options]="everyone"
          help="Only people you share a chat with ever see this. If you choose Nobody, you can't see theirs either." />
        <app-setting-choice key="photoVisibility" label="Profile photo" [options]="everyone" />
        <app-setting-choice key="groupAddPolicy" label="Who can add me to groups" [options]="contacts" />
        <app-setting-choice key="callPolicy" label="Who can call me" [options]="callers" />
      </div>
      <p class="note">Contacts are the people you share a chat with.</p>
    </section>
    <section aria-labelledby="receipts-title">
      <h3 id="receipts-title">Messages</h3>
      <div class="rows">
        <app-setting-switch key="readReceipts" icon="check-check" label="Read receipts"
          help="Turn off to stop sharing when you've read direct messages. You won't see other people's either. Groups always show reads." />
        <app-setting-switch key="messageRequests" icon="inbox" label="Message requests"
          help="First messages from people you share no chat with wait until you accept them. If you turn this off, they go straight to your chats, and those people become contacts." />
      </div>
    </section>
    <section aria-label="Blocked people">
      <app-blocked-people />
    </section>
  `,
})
export class PrivacySettingsComponent {
  readonly contacts = [
    { value: 'everyone', label: 'Everyone' },
    { value: 'contacts', label: 'Contacts' },
  ];
  readonly everyone = [...this.contacts, { value: 'nobody', label: 'Nobody' }];
  /** As on Android: a call needs a shared chat, so Everyone would mean the same as Contacts. */
  readonly callers = this.everyone.slice(1);
}
