import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { IUser } from 'src/app/models/user.interface';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { ChatService } from '../../services/chat.service';
import { ProfileEditComponent } from '../profile-edit/profile-edit.component';
import { AccountSettingsComponent } from './account-settings.component';
import { AppearanceSettingsComponent } from './appearance-settings.component';
import { ChatSettingsComponent } from './chat-settings.component';
import { DeviceSettingsComponent } from './device-settings.component';
import { NotificationSettingsComponent } from './notification-settings.component';
import { PrivacySettingsComponent } from './privacy-settings.component';
import { ReportsSettingsComponent } from './reports-settings.component';
import { ReportsService } from '../../services/reports.service';
import { SettingSaver } from './setting-saver';

export type SettingsSection =
  | 'profile'
  | 'privacy'
  | 'notifications'
  | 'chats'
  | 'appearance'
  | 'devices'
  | 'account'
  | 'reports';

const SECTIONS: { id: SettingsSection; title: string; icon: string }[] = [
  { id: 'profile', title: 'Profile', icon: 'user' },
  { id: 'privacy', title: 'Privacy', icon: 'lock' },
  { id: 'notifications', title: 'Notifications', icon: 'bell' },
  { id: 'chats', title: 'Chats', icon: 'message' },
  { id: 'appearance', title: 'Appearance', icon: 'sun' },
  { id: 'devices', title: 'Devices', icon: 'monitor' },
  { id: 'account', title: 'Account', icon: 'key' },
];

/** These show the shared settings, so they wait until the server has sent them. */
const NEEDS_SETTINGS: SettingsSection[] = ['privacy', 'notifications', 'chats', 'appearance'];

/**
 * Settings (ux-design.md §6): the sections on the left and the open one beside them. On a phone,
 * the list first, then each section as a screen of its own.
 */
@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [SettingSaver],
  imports: [
    AccountSettingsComponent,
    AppearanceSettingsComponent,
    ChatSettingsComponent,
    DeviceSettingsComponent,
    IconComponent,
    NotificationSettingsComponent,
    PrivacySettingsComponent,
    ProfileEditComponent,
    ReportsSettingsComponent,
  ],
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.scss'],
})
export class SettingsComponent {
  readonly me = input<IUser>({});
  /** The open section; null is the phone's list (wider screens then show Profile). */
  readonly section = input<SettingsSection | null>(null);
  readonly sectionChange = output<SettingsSection | null>();
  readonly saved = output<IUser>();
  readonly close = output<void>();
  readonly logout = output<void>();
  /** The account is gone; this device forgets it. */
  readonly deleted = output<void>();

  readonly chatService = inject(ChatService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');

  /** How many reports wait, for a moderator of this server. Null for everyone else. */
  readonly openReports = signal<number | null>(null);
  readonly sections = computed(() =>
    this.openReports() === null
      ? SECTIONS
      : [...SECTIONS, { id: 'reports' as const, title: 'Reports', icon: 'flag' }],
  );
  private readonly media = matchMedia('(min-width: 768px)');
  readonly wide = signal(this.media.matches);
  readonly current = computed(() => {
    const id = this.section() ?? (this.wide() ? 'profile' : null);
    return this.sections().find((s) => s.id === id) ?? null;
  });
  /** The section can't show yet: the settings haven't arrived. */
  readonly waiting = computed(
    () =>
      !this.chatService.settings() && !!this.current() && NEEDS_SETTINGS.includes(this.current()!.id),
  );

  constructor() {
    // Failing only hides the section; opening settings again asks again.
    void inject(ReportsService)
      .access()
      .then(({ moderator, open }) => this.openReports.set(moderator ? open : null))
      .catch(() => undefined);

    const onResize = () => this.wide.set(this.media.matches);
    this.media.addEventListener('change', onResize);
    inject(DestroyRef).onDestroy(() => this.media.removeEventListener('change', onResize));

    // On a phone the screen changes under the finger or the keyboard: focus follows it.
    let before = this.current();
    let first = true;
    effect(() => {
      const now = this.current();
      const left = before;
      before = now;
      if (first || this.wide() || now === left) {
        first = false;
        return;
      }
      afterNextRender(
        () =>
          now
            ? this.title().nativeElement.focus()
            : this.host.nativeElement.querySelector<HTMLElement>(`[data-section="${left?.id}"]`)?.focus(),
        { injector: this.injector },
      );
    });
  }

  /** The header's arrow: from a phone's section to the list, otherwise out of settings. */
  back() {
    if (this.wide() || !this.current()) {
      this.close.emit();
    } else {
      this.sectionChange.emit(null);
    }
  }
}
