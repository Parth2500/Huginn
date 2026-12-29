import { AfterViewInit, Component, ElementRef, HostListener, Injector, OnChanges, afterNextRender, computed, inject, input, output, signal, viewChild, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { IUser } from 'src/app/models/user.interface';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { isRequest } from '../../helpers/chat-display';
import { ChatService } from '../../services/chat.service';
import { keepPresence } from '../../helpers/presence';
import { ProfileService } from '../../services/profile.service';
import { IconComponent } from '../../../shared/icon/icon.component';
import { AvatarComponent } from '../../../shared/avatar/avatar.component';

import { BlockDialogComponent } from '../block-dialog/block-dialog.component';
import { ReportDialogComponent } from '../report-dialog/report-dialog.component';
import { ChatsStore } from '../../state/chats.store';
import { DisplayNamePipe } from '../../../shared/pipes/display-name.pipe';

/** Another person's profile: photo, names, bio, presence and when they joined. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
    selector: 'app-profile-panel',
    templateUrl: './profile-panel.component.html',
    styleUrls: ['./profile-panel.component.scss'],
    imports: [
    IconComponent,
    AvatarComponent,
    DisplayNamePipe,
    BlockDialogComponent,
    ReportDialogComponent
],
})
export class ProfilePanelComponent implements OnChanges, AfterViewInit {
  private profiles = inject(ProfileService);
  /** Async results (searches, uploads) arrive outside an input change or event. */
  private cdr = inject(ChangeDetectorRef);

  /** What we already know (from the chat); refreshed from the server on open. */
  readonly person = input.required<IUser>();
  readonly me = input<IUser>({});
  readonly online = input(false);
  /** Hide "Message" when the panel was opened from the chat with this person. */
  readonly inChatWith = input(false);
  readonly close = output<void>();
  readonly message = output<IUser>();
  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>('closeButton');

  private readonly blockButton = viewChild<ElementRef<HTMLButtonElement>>('blockButton');
  private readonly reportButton = viewChild<ElementRef<HTMLButtonElement>>('reportButton');
  private readonly chatService = inject(ChatService);
  private readonly chats = inject(ChatsStore);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);

  readonly blocked = computed(() => this.chatService.blockedIds().has(this.person().Id));
  /** "Online", "Last seen today at 14:02", or nothing when it isn't shared. */
  private readonly status = keepPresence(computed(() => (this.blocked() || this.isMe ? undefined : this.person().Id)));
  readonly presence = computed(() => {
    const text = this.blocked() ? 'blocked' : this.status();
    return text && text[0].toUpperCase() + text.slice(1);
  });
  /** They're in your message requests, which blocking deletes. */
  readonly request = computed(() => {
    const chat = this.chats.directWith(this.person().Id!);
    return !!chat && isRequest(chat);
  });
  /** The block dialog is open. */
  readonly asking = signal(false);
  readonly reporting = signal(false);
  readonly busy = signal(false);

  profile: IUser | null = null;
  failed = false;

  get shown(): IUser {
    return this.profile ?? this.person();
  }

  get isMe(): boolean {
    return this.person()?.Id === this.me().Id;
  }

  ngOnChanges(): void {
    this.profile = null;
    this.failed = false;
    const person = this.person();
    if (person?.Id === undefined) {
      return;
    }
    const id = person.Id;
    this.profiles.getProfile(id).subscribe({
      next: (profile) => {
        if (this.person()?.Id === id) {
          this.profile = profile;
          this.cdr.markForCheck();
        }
      },
      error: () => {
        this.failed = true;
        this.cdr.markForCheck();
      },
    });
  }

  ngAfterViewInit(): void {
    setTimeout(() => this.closeButton()?.nativeElement.focus());
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    // Esc in the block or report dialog cancels only the dialog.
    if (!this.asking() && !this.reporting()) {
      this.close.emit();
    }
  }

  async toggleBlock() {
    if (!this.blocked()) {
      this.asking.set(true);
      return;
    }
    const { Id, username } = this.person();
    this.busy.set(true);
    const error = await this.chatService.setBlocked(Id!, false);
    this.busy.set(false);
    if (error) {
      this.toast.error(error);
    } else {
      this.toast.show(`You unblocked @${username}.`);
    }
  }

  endAsking() {
    this.asking.set(false);
    afterNextRender(() => this.blockButton()?.nativeElement.focus(), { injector: this.injector });
  }

  endReporting() {
    this.reporting.set(false);
    afterNextRender(() => this.reportButton()?.nativeElement.focus(), { injector: this.injector });
  }

  joined(): string | null {
    const raw = this.shown?.created_at;
    return raw ? new Date(raw).toLocaleDateString([], { month: 'long', year: 'numeric' }) : null;
  }
}
