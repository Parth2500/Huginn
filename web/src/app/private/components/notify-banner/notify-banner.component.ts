import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { IconComponent } from '../../../shared/icon/icon.component';
import { NotificationsService } from '../../services/notifications.service';

/** "Get notified about new messages", at the top of the rail (ux-design.md §5.1). */
@Component({
  selector: 'app-notify-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    @if (blocked()) {
      <section class="banner" role="status">
        <p>Notifications are blocked. Allow them in your browser's site settings for Huginn.</p>
        <div class="actions">
          <button type="button" (click)="blocked.set(false)">Close</button>
        </div>
      </section>
    } @else if (hasChats() && notifications.bannerDue()) {
      <section class="banner" aria-label="Notifications">
        <p><app-icon name="bell" />Get notified about new messages.</p>
        <div class="actions">
          <button type="button" class="on" (click)="turnOn()">Turn on</button>
          <button type="button" (click)="notifications.notNow()">Not now</button>
        </div>
      </section>
    }
  `,
  styles: `
    .banner {
      margin: 8px 8px 0;
      padding: 10px 12px;
      border-radius: var(--radius-m);
      background: var(--side-bg-2);
      font-size: 14px;
    }
    p { display: flex; gap: 8px; margin: 0 0 8px; }
    app-icon { flex: none; width: 18px; height: 18px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    button {
      min-height: 32px;
      padding: 0 12px;
      border: 1px solid var(--side-line);
      border-radius: var(--radius-m);
      background: transparent;
      color: var(--side-text);
      font-weight: 600;
      cursor: pointer;
    }
    .on { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  `,
})
export class NotifyBannerComponent {
  readonly notifications = inject(NotificationsService);
  readonly hasChats = input(false);
  /** Just declined at the browser's prompt: say how to undo that, once. */
  readonly blocked = signal(false);

  async turnOn() {
    this.blocked.set((await this.notifications.turnOn()) === 'denied');
  }
}
