import { DatePipe, NgClass } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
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
import { ReportDialogComponent } from '../report-dialog/report-dialog.component';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { DisplayNamePipe } from 'src/app/shared/pipes/display-name.pipe';
import { InitialsPipe, TonePipe } from 'src/app/shared/pipes/avatar.pipes';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { personName } from '../../helpers/chat-display';
import { personMatches } from '../../helpers/local-search';
import { ChatService } from '../../services/chat.service';
import { squareAvatar } from '../../services/profile.service';
import { GroupInvitesComponent } from '../group-invites/group-invites.component';
import { SelectUsersComponent } from '../select-users/select-users.component';
import { WatchPresenceDirective } from '../../helpers/watch-presence.directive';

/** Longer member lists get a search field (product-spec.md §4.2). */
const SEARCHABLE_FROM = 11;

const RANK = { owner: 0, admin: 1, member: 2 };

export interface Question {
  title: string;
  body: string;
  action: string;
  run: () => Promise<unknown>;
}

/**
 * Group info (ux-design.md §4.2–4.6). It shows only what your role allows; the server checks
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
    GroupInvitesComponent,
    ConfirmDialogComponent,
    ReportDialogComponent,
  ],
})
export class GroupInfoComponent implements AfterViewInit {
  private readonly chatService = inject(ChatService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly http = inject(HttpClient);

  readonly chat = input.required<Chat>();
  readonly me = input<IUser>({});
  readonly onlineIds = input<Set<number>>(new Set());
  /** Opened from "2 people want to join". */
  readonly review = input(false);
  readonly close = output<void>();
  readonly openProfile = output<IUser>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly busy = signal(false);
  readonly adding = signal(false);
  readonly chosen = signal<IUser[]>([]);
  readonly question = signal<Question | null>(null);
  /** The button that opened the question, to go back to. */
  private askedFrom: Element | null = null;
  /** Who takes over when the owner leaves. */
  readonly heirId = signal<number | null>(null);
  readonly leaving = signal(false);
  /** Reporting the group to the moderators. */
  readonly reporting = signal(false);
  /**
   * How the last action went, said inside the dialog: while it's open, screen readers can't reach
   * the toasts behind it.
   */
  readonly outcome = signal<{ text: string; failed: boolean } | null>(null);
  /** What's typed in the member search. */
  readonly filter = signal('');

  readonly active = computed(() => this.chat().me.status === 'active');
  private readonly role = computed(() => this.chat().me.role);
  readonly isOwner = computed(() => this.active() && this.role() === 'owner');
  readonly isAdmin = computed(() => this.active() && this.role() !== 'member');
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
  readonly memberIds = computed(() => new Set(this.chat().members.map((m) => m.Id!)));
  readonly searchable = computed(() => this.chat().members.length >= SEARCHABLE_FROM);
  readonly shown = computed(() => {
    const words = this.searchable() ? this.filter().trim() : '';
    return this.members().filter((m) => personMatches(m, words));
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

  /** Closes the native dialog first, so focus goes back to where it was opened from. */
  dismiss() {
    this.dialog().nativeElement.close();
    this.close.emit();
  }

  /** `done` is read out once it has worked. */
  async act(event: string, data: Record<string, unknown> = {}, done = ''): Promise<boolean> {
    const from = document.activeElement;
    this.outcome.set(null);
    this.busy.set(true);
    const error = await this.chatService.group(event, { ...data, chatId: this.chat().id });
    this.busy.set(false);
    this.report(error ?? done, !!error);
    // The buttons were disabled meanwhile, which takes the focus off them.
    this.keepFocus(from);
    return !error;
  }

  /** Says how an action went: here, or for a failure after the dialog has closed, in a toast. */
  private report(text: string, failed: boolean) {
    if (!this.destroyRef.destroyed) {
      this.outcome.set({ text, failed });
    } else if (failed) {
      this.toast.error(text);
    }
  }

  /** Puts the focus on `target`, or on the member list's title if that has gone. */
  private keepFocus(target: Element | string | null) {
    if (this.destroyRef.destroyed) {
      return; // closed while the action was still running
    }
    afterNextRender(
      () => {
        const dialog = this.dialog().nativeElement;
        const now = document.activeElement;
        // Never away from something the person has moved to since.
        if (!dialog.open || this.question() || (now && now !== document.body && now !== dialog)) {
          return;
        }
        const found = typeof target === 'string' ? dialog.querySelector(target) : target;
        const usable = found && found !== dialog && dialog.contains(found) ? found : null;
        const left = dialog.querySelector('#members-title') ?? dialog.querySelector('header button');
        ((usable ?? left) as HTMLElement).focus();
      },
      { injector: this.injector },
    );
  }

  setRole(member: ChatMember) {
    const role = member.role === 'admin' ? 'member' : 'admin';
    const done = `${personName(member)} is ${role === 'admin' ? 'now' : 'no longer'} an admin.`;
    void this.act('role', { userId: member.Id, role }, done);
  }

  saveInfo(title: string, description: string) {
    void this.act('update', { title, description }, 'Group info saved.');
  }

  saveSetting(key: string, value: string) {
    void this.act('settings', { [key]: value as GroupPolicy }, 'Setting saved.');
  }

  async addChosen() {
    const people = this.chosen();
    const done = people.length === 1 ? `${personName(people[0])} was added.` : `${people.length} people were added.`;
    if (await this.act('add', { userIds: people.map((u) => u.Id) }, done)) {
      this.chosen.set([]);
      this.stopAdding();
    }
  }

  startAdding() {
    this.adding.set(true);
    this.keepFocus('[role=combobox]');
  }

  stopAdding() {
    this.adding.set(false);
    this.keepFocus('.add-members');
  }

  choose(user: IUser) {
    this.chosen.update((list) => [...list, user]);
  }

  unchoose(user: IUser) {
    this.chosen.update((list) => list.filter((u) => u.Id !== user.Id));
  }

  askRemove(member: ChatMember) {
    this.ask({
      title: `Remove ${personName(member)}?`,
      body: 'They keep the messages they have, and see nothing new.',
      action: 'Remove',
      run: () => this.act('remove', { userId: member.Id }, `${personName(member)} was removed.`),
    });
  }

  askLeave() {
    if (this.isOwner() && this.others().length > 0) {
      // Preselect the longest-listed admin.
      this.heirId.set((this.others().find((m) => m.role === 'admin') ?? this.others()[0]).Id!);
      this.leaving.set(true);
      this.keepFocus('#heir');
      return;
    }
    this.ask({
      title: `Leave ${this.chat().title}?`,
      body: "You keep the messages you have. You won't get new ones.",
      action: 'Leave group',
      run: () => this.act('leave', {}, 'You have left the group.'),
    });
  }

  async leaveAndTransfer() {
    if (await this.act('leave', { newOwnerId: this.heirId() }, 'You have left the group.')) {
      this.stopLeaving();
    }
  }

  stopLeaving() {
    this.leaving.set(false);
    this.keepFocus('.leave');
  }

  askDelete() {
    this.ask({
      title: `Delete ${this.chat().title} for everyone?`,
      body: 'Every member loses the group and its messages. This cannot be undone.',
      action: 'Delete group',
      run: () => this.act('delete'),
    });
  }

  ask(question: Question) {
    this.askedFrom = document.activeElement;
    this.question.set(question);
  }

  async confirm() {
    const question = this.question();
    this.question.set(null);
    await question?.run();
  }

  startReporting() {
    this.askedFrom = document.activeElement;
    this.reporting.set(true);
  }

  endReporting(sent: boolean) {
    this.reporting.set(false);
    if (sent) {
      this.report('Report sent.', false);
    }
    this.keepFocus(this.askedFrom);
  }

  cancelQuestion() {
    this.question.set(null);
    this.keepFocus(this.askedFrom);
  }

  async choosePhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    this.outcome.set(null);
    this.busy.set(true);
    try {
      const body = new FormData();
      body.append('avatar', await squareAvatar(file));
      await firstValueFrom(this.http.post(`api/chats/${this.chat().id}/photo`, body));
      this.report('Photo changed.', false);
    } catch (error) {
      const message = (error as HttpErrorResponse).error?.message;
      this.report(typeof message === 'string' ? message : "That photo couldn't be uploaded.", true);
    } finally {
      this.busy.set(false);
      this.keepFocus(input);
    }
  }
}
