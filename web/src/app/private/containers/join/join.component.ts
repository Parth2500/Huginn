import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { appLink } from 'src/app/core/app-link';
import { AuthService } from 'src/app/core/auth.service';
import { returnAfterSignIn } from 'src/app/core/return-to';
import { InvitePreview } from 'src/app/models/chat.interface';
import { AuthLayoutComponent } from 'src/app/public/components/auth-layout/auth-layout.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { InvitesService, inviteError } from '../../services/invites.service';

/** Where an invite link leads (product-spec.md §4.9): the group's card, and joining it. */
@Component({
  selector: 'app-join',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AuthLayoutComponent, IconComponent, RouterLink],
  templateUrl: './join.component.html',
  styleUrls: ['./join.component.scss'],
})
export class JoinComponent implements OnInit {
  private readonly invites = inject(InvitesService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  readonly me = inject(AuthService).me;

  /** From the address. */
  readonly code = input.required<string>();

  readonly group = signal<InvitePreview | null>(null);
  /** The link itself is no good, so trying again won't help. */
  readonly dead = signal(false);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  private readonly said = viewChild<ElementRef<HTMLElement>>('said');

  /** The same link in the Android app, on a phone that may have it. */
  readonly app = computed(() => appLink(`/join/${this.code()}`));

  readonly heading = computed(() => (this.dead() ? "This link doesn't work" : "You're invited to a group"));

  /** Where you stand, when there's nothing to choose. */
  readonly standing = computed(() => {
    switch (this.group()?.state) {
      case 'waiting':
        return 'You asked to join. The group shows up in your chats once an admin lets you in.';
      case 'declined':
        return "An admin turned down your request, so this link won't let you in.";
      case 'full':
        return 'This group is full. Ask an admin to make room, then open the link again.';
      case 'member':
        return "You're already in this group.";
      default:
        return null;
    }
  });

  ngOnInit() {
    void this.load();
  }

  load() {
    return this.run(() => this.invites.preview(this.code()));
  }

  async join() {
    const group = await this.run(() => this.invites.join(this.code()));
    if (group?.state === 'member') {
      await this.open();
    } else if (group) {
      // The button that had the focus is gone.
      afterNextRender(() => this.said()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  open() {
    return this.router.navigate(['/private/dashboard'], { queryParams: { chat: this.group()!.chatId } });
  }

  private async run(request: () => Promise<InvitePreview>): Promise<InvitePreview | null> {
    if (this.busy()) {
      return null;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const group = await request();
      this.group.set(group);
      return group;
    } catch (error) {
      const status = (error as HttpErrorResponse).status;
      if (status === 401) {
        returnAfterSignIn(`/join/${this.code()}`);
        void this.router.navigate(['/public/login']);
        return null;
      }
      this.dead.set(status === 404);
      this.error.set(inviteError(error));
      return null;
    } finally {
      this.busy.set(false);
    }
  }
}
