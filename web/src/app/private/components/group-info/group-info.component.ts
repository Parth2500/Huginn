import { DatePipe, NgClass } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Chat, ChatMember, GroupPolicy } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { DisplayNamePipe } from 'src/app/shared/pipes/display-name.pipe';
import { InitialsPipe, TonePipe } from 'src/app/shared/pipes/avatar.pipes';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { personName } from '../../helpers/chat-display';
import { ChatService } from '../../services/chat.service';
import { squareAvatar } from '../../services/profile.service';
import { SelectUsersComponent } from '../select-users/select-users.component';
import { WatchPresenceDirective } from '../../helpers/watch-presence.directive';

const RANK = { owner: 0, admin: 1, member: 2 };

interface Question {
  title: string;
  body: string;
  action: string;
  run: () => Promise<unknown>;
}

/**
 * Group info (ux-design.md §4.2–4.5). It shows only what your role allows; the server checks
 * every action again.
 */
@Component({
  selector: 'app-group-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './group-info.component.html',
  styleUrls: ['./group-info.component.scss'],
  imports: [
    NgClass,
    DatePipe,
    AvatarComponent,
    IconComponent,
    WatchPresenceDirective,
    DisplayNamePipe,
    InitialsPipe,
    TonePipe,
    SelectUsersComponent,
    ConfirmDialogComponent,
  ],
})
export class GroupInfoComponent implements AfterViewInit {
  private readonly chatService = inject(ChatService);
  private readonly toast = inject(ToastService);
  private readonly http = inject(HttpClient);

  readonly chat = input.required<Chat>();
  readonly me = input<IUser>({});
  readonly onlineIds = input<Set<number>>(new Set());
  readonly close = output<void>();
  readonly openProfile = output<IUser>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly busy = signal(false);
  readonly adding = signal(false);
  readonly chosen = signal<IUser[]>([]);
  readonly question = signal<Question | null>(null);
  /** Who takes over when the owner leaves. */
  readonly heirId = signal<number | null>(null);
  readonly leaving = signal(false);

  readonly active = computed(() => this.chat().me.status === 'active');
  private readonly role = computed(() => this.chat().me.role);
  readonly isOwner = computed(() => this.active() && this.role() === 'owner');
  private readonly isAdmin = computed(() => this.active() && this.role() !== 'member');
  readonly canEdit = computed(
    () => this.isAdmin() || (this.active() && this.chat().policies.editInfo === 'all'),
  );
  readonly canAdd = computed(
    () => this.isAdmin() || (this.active() && this.chat().policies.addMember === 'all'),
  );

  /** You first, then the owner, admins, and everyone else by name. */
  readonly members = computed(() => {
    const mine = this.me().Id;
    return [...this.chat().members].sort(
      (a, b) =>
        Number(b.Id === mine) - Number(a.Id === mine) ||
        RANK[a.role] - RANK[b.role] ||
        personName(a).localeCompare(personName(b)),
    );
  });
  readonly others = computed(() => this.members().filter((m) => m.Id !== this.me().Id));

  readonly settings = [
    { key: 'editInfo', label: 'Who can edit group info' },
    { key: 'addMember', label: 'Who can add members' },
    { key: 'send', label: 'Who can send messages' },
  ] as const;

  ngAfterViewInit() {
    this.dialog().nativeElement.showModal();
  }

  canRemove(member: ChatMember) {
    return member.Id !== this.me().Id && (this.isOwner() || (this.isAdmin() && member.role === 'member'));
  }

  async act(event: string, data: Record<string, unknown> = {}): Promise<boolean> {
    this.busy.set(true);
    const error = await this.chatService.group(event, { ...data, chatId: this.chat().id });
    this.busy.set(false);
    if (error) {
      this.toast.error(error);
    }
    return !error;
  }

  saveInfo(title: string, description: string) {
    void this.act('update', { title, description });
  }

  saveSetting(key: string, value: string) {
    void this.act('settings', { [key]: value as GroupPolicy });
  }

  async addChosen() {
    if (await this.act('add', { userIds: this.chosen().map((u) => u.Id) })) {
      this.adding.set(false);
      this.chosen.set([]);
    }
  }

  choose(user: IUser) {
    if (this.chat().members.some((m) => m.Id === user.Id)) {
      this.toast.show(`${personName(user)} is already in this group.`);
      return;
    }
    this.chosen.update((list) => [...list, user]);
  }

  unchoose(user: IUser) {
    this.chosen.update((list) => list.filter((u) => u.Id !== user.Id));
  }

  askRemove(member: ChatMember) {
    this.question.set({
      title: `Remove ${personName(member)}?`,
      body: 'They keep the messages they have, and see nothing new.',
      action: 'Remove',
      run: () => this.act('remove', { userId: member.Id }),
    });
  }

  askLeave() {
    if (this.isOwner() && this.others().length > 0) {
      // Preselect the longest-listed admin.
      this.heirId.set((this.others().find((m) => m.role === 'admin') ?? this.others()[0]).Id!);
      this.leaving.set(true);
      return;
    }
    this.question.set({
      title: `Leave ${this.chat().title}?`,
      body: "You keep the messages you have. You won't get new ones.",
      action: 'Leave group',
      run: () => this.act('leave'),
    });
  }

  async leaveAndTransfer() {
    if (await this.act('leave', { newOwnerId: this.heirId() })) {
      this.leaving.set(false);
    }
  }

  askDelete() {
    this.question.set({
      title: `Delete ${this.chat().title} for everyone?`,
      body: 'Every member loses the group and its messages. This cannot be undone.',
      action: 'Delete group',
      run: () => this.act('delete'),
    });
  }

  async confirm() {
    const question = this.question();
    this.question.set(null);
    await question?.run();
  }

  async choosePhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    this.busy.set(true);
    try {
      const body = new FormData();
      body.append('avatar', await squareAvatar(file));
      await firstValueFrom(this.http.post(`api/chats/${this.chat().id}/photo`, body));
    } catch (error) {
      const message = (error as HttpErrorResponse).error?.message;
      this.toast.error(typeof message === 'string' ? message : "That photo couldn't be uploaded.");
    } finally {
      this.busy.set(false);
    }
  }
}
