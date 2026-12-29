import { DatePipe } from '@angular/common';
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
  untracked,
} from '@angular/core';
import { Chat, GroupInvite, InviteExpiry, JoinRequest } from 'src/app/models/chat.interface';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { DisplayNamePipe } from 'src/app/shared/pipes/display-name.pipe';
import { personName } from '../../helpers/chat-display';
import { InvitesService, inviteError, inviteUrl } from '../../services/invites.service';
import type { Question } from '../group-info/group-info.component';

/** A group's invite links and the people asking to join, in Group info, for its admins. */
@Component({
  selector: 'app-group-invites',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, AvatarComponent, IconComponent, DisplayNamePipe],
  templateUrl: './group-invites.component.html',
  styleUrls: ['./group-invites.component.scss'],
})
export class GroupInvitesComponent {
  private readonly service = inject(InvitesService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly chat = input.required<Chat>();
  /** Opened to answer the people asking: go to them. */
  readonly review = input(false);
  /** How an action went, for the dialog to say. */
  readonly said = output<{ text: string; failed: boolean }>();
  readonly ask = output<Question>();

  /** Null until the server has answered. */
  readonly invites = signal<GroupInvite[] | null>(null);
  readonly requests = signal<JoinRequest[]>([]);
  readonly failed = signal(false);
  readonly creating = signal(false);
  private busy = false;
  private loads = 0;
  private latest = Promise.resolve();
  private revealed = false;

  readonly url = inviteUrl;
  readonly canShare = typeof navigator.share === 'function';

  /** Someone asked, was answered or came in, here or on another admin's device. */
  private readonly version = computed(
    () => `${this.chat().id} ${this.chat().joinRequests ?? 0} ${this.chat().members.length}`,
  );

  constructor() {
    effect(() => {
      this.version();
      untracked(() => void this.load());
    });
  }

  /** Done once the newest answer is on screen, also when another load overtakes this one. */
  load(): Promise<void> {
    return (this.latest = this.fetch(++this.loads));
  }

  private async fetch(load: number): Promise<void> {
    this.failed.set(false);
    try {
      const { invites, requests } = await this.service.list(this.chat().id);
      if (load !== this.loads) {
        return this.latest;
      }
      if (this.destroyRef.destroyed) {
        return;
      }
      this.invites.set(invites);
      this.requests.set(requests);
      if (this.review() && !this.revealed && requests.length) {
        this.revealed = true;
        this.focus('#asking-title');
      }
    } catch {
      if (load !== this.loads) {
        return this.latest;
      }
      this.failed.set(true);
    }
  }

  startCreating() {
    this.creating.set(true);
    this.focus('#invite-expiry');
  }

  stopCreating() {
    this.creating.set(false);
    this.focus('.create');
  }

  async create(expiresIn: string, needsApproval: boolean) {
    const options = { expiresIn: (expiresIn || null) as InviteExpiry | null, needsApproval };
    if (await this.act(() => this.service.create(this.chat().id, options), 'Invite link created.')) {
      this.creating.set(false);
      this.focus('.copy');
    }
  }

  async copy(invite: GroupInvite) {
    try {
      await navigator.clipboard.writeText(inviteUrl(invite.code));
      this.said.emit({ text: 'Link copied.', failed: false });
      this.copied.set(invite.id);
    } catch {
      this.said.emit({ text: "The link couldn't be copied. Select it and copy it yourself.", failed: true });
    }
  }
  /** The link whose button says "Copied". */
  readonly copied = signal<number | null>(null);

  async share(invite: GroupInvite) {
    // Closing the share sheet is an error too, and nothing to report.
    await navigator
      .share({ title: `Join ${this.chat().title} on Huginn`, url: inviteUrl(invite.code) })
      .catch(() => undefined);
  }

  askRevoke(invite: GroupInvite) {
    this.ask.emit({
      title: 'Revoke this invite link?',
      body: 'It stops working at once. People who joined with it stay in the group.',
      action: 'Revoke link',
      run: async () => {
        if (await this.act(() => this.service.revoke(this.chat().id, invite.id), 'Invite link revoked.')) {
          this.focus('#invites-title');
        }
      },
    });
  }

  async decide({ user }: JoinRequest, letIn: boolean) {
    const done = letIn ? `${personName(user)} joined.` : `${personName(user)} was turned down.`;
    if (await this.act(() => this.service.decide(this.chat().id, user.Id!, letIn), done)) {
      this.focus('#asking-title, #invites-title');
    }
  }

  /** One at a time. The buttons aren't disabled meanwhile, which would take the focus off them. */
  private async act(run: () => Promise<unknown>, done: string): Promise<boolean> {
    if (this.busy) {
      return false;
    }
    this.busy = true;
    let failure: string | null = null;
    try {
      await run();
    } catch (error) {
      failure = inviteError(error);
    }
    // Also after a failure: another admin may have been quicker.
    await this.load();
    this.busy = false;
    if (!this.destroyRef.destroyed) {
      this.said.emit({ text: failure ?? done, failed: !!failure });
    }
    return !failure;
  }

  private focus(selector: string) {
    if (!this.destroyRef.destroyed) {
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
        injector: this.injector,
      });
    }
  }
}
