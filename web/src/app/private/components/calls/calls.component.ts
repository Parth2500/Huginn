import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Chat, PastCall } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { DisplayNamePipe } from 'src/app/shared/pipes/display-name.pipe';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { callLength, contacts } from '../../helpers/chat-display';
import { dayAndTime } from '../../helpers/time-words';
import { CallsService } from '../../services/calls.service';
import { ChatService } from '../../services/chat.service';

/** The Calls tab: the calls you made and got, as on Android, and the people you can call. */
@Component({
  selector: 'app-calls',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, IconComponent, DisplayNamePipe],
  template: `
    <header>
      <h1>{{ picking() ? 'New call' : 'Calls' }}</h1>
      <button type="button" class="btn" [class.btn-primary]="!picking()" [class.btn-secondary]="picking()"
        (click)="picking.set(!picking())">
        @if (picking()) { Cancel } @else { <app-icon name="phone" />New call }
      </button>
    </header>
    @if (picking()) {
      <ul aria-label="People you can call">
        @for (person of people(); track person.Id) {
          <li>
            <button type="button" class="row" [disabled]="taken()" (click)="call(person)">
              <app-avatar [user]="person" />
              <span class="lines">
                <span class="name">{{ person | displayName }}</span>
                <span class="sub">&#64;{{ person.username }}</span>
              </span>
              <app-icon name="phone" />
            </button>
          </li>
        } @empty {
          <li class="none">You can call the people you chat with. Start a chat first.</li>
        }
      </ul>
    } @else {
      <div class="filters" role="group" aria-label="Filter calls">
        <button type="button" [attr.aria-pressed]="!missedOnly()" (click)="missedOnly.set(false)">All</button>
        <button type="button" [attr.aria-pressed]="missedOnly()" (click)="missedOnly.set(true)">Missed</button>
      </div>
      <ul aria-label="Recent calls">
        @for (past of shown(); track past.id) {
          <li>
            <button type="button" class="row" (click)="openChat.emit(past.chatId)">
              <app-avatar [user]="past.person" />
              <span class="lines">
                <span class="name" [class.missed]="past.way === 'missed'">{{ past.person | displayName }}</span>
                <span class="sub">{{ line(past) }}</span>
              </span>
            </button>
            <button type="button" class="icon-btn" [disabled]="taken()" (click)="call(past.person)"
              [attr.aria-label]="'Call ' + (past.person | displayName)" title="Call back">
              <app-icon name="phone" />
            </button>
          </li>
        } @empty {
          <li class="none" role="status">
            @if (failed()) {
              Couldn't load your calls. They show when the connection is back.
            } @else if (!calls()) {
              Loading…
            } @else {
              {{ missedOnly() ? 'No missed calls.' : 'No calls yet. Choose New call to call someone.' }}
            }
          </li>
        }
      </ul>
    }
  `,
  styleUrls: ['./calls.component.scss'],
})
export class CallsComponent {
  private readonly service = inject(CallsService);
  private readonly chat = inject(ChatService);
  private readonly toast = inject(ToastService);

  readonly chats = input<Chat[]>([]);
  readonly me = input.required<IUser>();
  readonly openChat = output<number>();

  readonly picking = signal(false);
  readonly missedOnly = signal(false);
  readonly calls = signal<PastCall[] | null>(null);
  readonly failed = signal(false);
  readonly taken = computed(() => !!this.service.live() || this.service.busy());
  readonly people = computed(() => contacts(this.chats(), this.me()));
  readonly shown = computed(() =>
    (this.calls() ?? []).filter((past) => !this.missedOnly() || past.way === 'missed'),
  );

  constructor() {
    // Now, once back online, and whenever a call here has ended.
    effect(() => {
      if (this.chat.connection() === 'online' && !this.service.live()) {
        untracked(() => void this.load());
      }
    });
  }

  line({ way, at, seconds }: PastCall) {
    const words = { out: 'Outgoing', in: 'Incoming', missed: 'Missed' }[way];
    return `${words} · ${dayAndTime(at)}${seconds > 0 ? ` · ${callLength(seconds)}` : ''}`;
  }

  async call(person: IUser) {
    const error = await this.service.start(person);
    if (error) {
      this.toast.error(error);
    } else {
      this.picking.set(false);
    }
  }

  private async load() {
    const calls = await this.service.history();
    this.failed.set(!calls);
    if (calls) {
      this.calls.set(calls);
    }
  }
}
