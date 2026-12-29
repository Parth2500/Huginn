import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { DndChoice, deviceZone, dndActive, dndEnd } from '../../helpers/notify-rules';
import { ChatService } from '../../services/chat.service';
import { NotificationsService } from '../../services/notifications.service';
import { QuietTimesComponent } from './quiet-times.component';
import { SettingSwitchComponent } from './setting-controls';
import { SavedTickComponent, SettingSaver } from './setting-saver';

/** Notifications on this device, then the settings every device shares (product-spec.md §6.2). */
@Component({
  selector: 'app-notification-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, IconComponent, QuietTimesComponent, SavedTickComponent, SettingSwitchComponent],
  styleUrls: ['./settings-rows.scss'],
  template: `
    <section aria-labelledby="device-title">
      <h3 id="device-title">This device</h3>
      <div class="row">
        <app-icon name="bell" />
        <div class="text">
          <span class="name" id="notify-device">System notifications</span>
          <span class="detail" id="notify-device-help">
            @switch (notifications.permission()) {
              @case ('denied') { Blocked in your browser. Allow them in its site settings for Huginn. }
              @case ('unsupported') { This browser can't show notifications. }
              @default { When Huginn is in the background or closed. }
            }
          </span>
        </div>
        <button type="button" class="switch" role="switch" (click)="toggleDevice()"
          [attr.aria-checked]="notifications.enabled() && notifications.permission() === 'granted'"
          [disabled]="notifications.permission() === 'denied' || notifications.permission() === 'unsupported'"
          aria-labelledby="notify-device" aria-describedby="notify-device-help"></button>
      </div>
    </section>
    <section aria-labelledby="all-title">
      <h3 id="all-title">All your devices</h3>
      <div class="rows">
        <app-setting-switch key="notifyPreviews" icon="message" label="Show previews"
          help="Sender and text. Off shows “New message”." />
        <app-setting-switch key="notifySounds" icon="bell" label="Sounds" />
        <div class="row">
          <app-icon name="users" />
          <label class="text name" for="group-mode">Group notifications</label>
          <app-saved-tick for="groupNotifyMode" />
          <select id="group-mode" class="input choice" #mode (change)="setGroups(mode)">
            <option value="all" [selected]="settings().groupNotifyMode === 'all'">All messages</option>
            <option value="mentions" [selected]="settings().groupNotifyMode === 'mentions'">Only replies to you</option>
          </select>
        </div>
        <app-setting-switch key="mentionsBreakMute" icon="reply" label="Replies break through mute" />
        <div class="row">
          <app-icon name="bell-off" />
          <div class="text">
            <label class="name" for="dnd">Do not disturb</label>
            @if (dndActive()) {
              <span class="detail">Until {{ settings().dndUntil | date: 'EEE HH:mm' }}</span>
            }
          </div>
          <app-saved-tick for="dndUntil" />
          <select id="dnd" class="input choice" #dnd (change)="setDnd(dnd)">
            <option value="" selected disabled>{{ dndActive() ? 'On' : 'Off' }}</option>
            @if (dndActive()) {
              <option value="off">Turn off</option>
            }
            <option value="1h">For 1 hour</option>
            <option value="8h">For 8 hours</option>
            <option value="tomorrow">Until tomorrow</option>
          </select>
        </div>
        <app-setting-switch key="quietHours" icon="clock" label="Quiet hours" [turningOn]="{ quietZone: zone }"
          help="Do not disturb at the same time every day." />
        @if (settings().quietHours) {
          <app-quiet-times />
        }
      </div>
    </section>
  `,
})
export class NotificationSettingsComponent {
  readonly notifications = inject(NotificationsService);
  readonly settings = inject(ChatService).notificationSettings;
  private readonly saver = inject(SettingSaver);
  readonly zone = deviceZone();

  async toggleDevice() {
    const on = this.notifications.enabled() && this.notifications.permission() === 'granted';
    await (on ? this.notifications.turnOff() : this.notifications.turnOn());
  }

  async setGroups(select: HTMLSelectElement) {
    await this.saver.save({ groupNotifyMode: select.value === 'mentions' ? 'mentions' : 'all' });
    select.value = this.settings().groupNotifyMode;
  }

  setDnd(select: HTMLSelectElement) {
    const choice = select.value as DndChoice | 'off';
    select.value = '';
    void this.saver.save({ dndUntil: choice === 'off' ? null : dndEnd(choice, new Date()) });
  }

  dndActive(): boolean {
    return dndActive(this.settings(), new Date());
  }
}
