import {
  ChangeDetectionStrategy,
  Component,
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
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Chat, ChatMessage, SavedMessage, Update } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { chatTitle, personName, plainText } from '../../helpers/chat-display';
import { shortWhen } from '../../helpers/time-words';
import { ChatService } from '../../services/chat.service';

/** The messages you saved, newest save first (product-spec.md §10). Choosing one shows it in its chat. */
@Component({
  selector: 'app-saved-messages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, IconComponent],
  template: `
    @if (rows().length > 0) {
      <ul aria-label="Saved messages">
        @for (row of rows(); track row.message.id) {
          <li>
            <button type="button" class="open" (click)="open.emit(row.message)">
              <app-avatar [user]="row.message.sender" />
              <span class="lines">
                <span class="top"><span class="name">{{ row.name }}</span> <time [attr.datetime]="row.message.createdAt">{{ row.when }}</time></span>
                @if (row.place) {
                  <span class="place">{{ row.place }}</span>
                }
                <span class="text">{{ row.text }}</span>
              </span>
            </button>
            <button type="button" class="unsave icon-btn" (click)="unsave(row.message)" title="Unsave"
              [attr.aria-label]="'Unsave message from ' + row.name">
              <app-icon name="star" [filled]="true" />
            </button>
          </li>
        }
      </ul>
      @if (next()) {
        <button type="button" class="more" (click)="loadMore()" [disabled]="loading()">
          {{ loading() ? 'Loading…' : 'Show older' }}
        </button>
      }
    } @else if (failed()) {
      <div class="empty" role="status">
        <p class="title">Couldn't load your saved messages</p>
        <p>They show when the connection is back.</p>
      </div>
    } @else if (!saved()) {
      <p class="note" role="status">Loading…</p>
    } @else {
      <div class="empty" role="status">
        <p class="title">No saved messages</p>
        <p>Choose Save in a message's menu to keep it here. Only you can see what you save.</p>
      </div>
    }
  `,
  styleUrls: ['./saved-messages.component.scss'],
})
export class SavedMessagesComponent {
  private readonly chatService = inject(ChatService);
  private readonly toast = inject(ToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  readonly me = input.required<IUser>();
  readonly open = output<ChatMessage>();

  readonly saved = signal<SavedMessage[] | null>(null);
  readonly next = signal<number | null>(null);
  readonly loading = signal(false);
  readonly failed = signal(false);
  private readonly chats = signal(new Map<number, Chat>());
  /** Only the latest load counts: the list can change while one is on its way. */
  private run = 0;
  /** What left the list since that load began: its answer may still hold it. */
  private gone: ((saved: SavedMessage) => boolean)[] = [];

  readonly rows = computed(() =>
    (this.saved() ?? []).map(({ message }) => {
      const chat = this.chats().get(message.chatId);
      const mine = message.sender?.Id === this.me().Id;
      return {
        message,
        name: mine ? 'You' : personName(message.sender),
        // In a direct chat, their name says it all; for your own message, say who it went to.
        place: !chat || (chat.kind === 'direct' && !mine) ? '' : `${chat.kind === 'direct' ? 'To' : 'In'} ${chatTitle(chat, this.me())}`,
        when: shortWhen(message.createdAt),
        text: message.text === null ? "This message can't be shown here." : plainText(message.text),
      };
    }),
  );

  constructor() {
    effect(() => {
      if (this.chatService.connection() === 'online') {
        untracked(() => void this.load());
      } else if (untracked(this.saved) === null && this.chatService.connection() === 'offline') {
        this.failed.set(true);
      }
    });
    this.chatService.applied.pipe(takeUntilDestroyed()).subscribe((update) => this.follow(update));
  }

  async loadMore() {
    const before = this.next();
    if (before && !this.loading()) {
      await this.load(before);
    }
  }

  async unsave(message: ChatMessage) {
    const index = this.rows().findIndex((row) => row.message.id === message.id);
    const error = await this.chatService.saveMessages([message.id], false);
    if (error) {
      this.toast.error(error);
      return;
    }
    this.drop([message.id]);
    // The button that had focus is gone: the next one takes it, or the way back.
    afterNextRender(
      () => {
        const rest = this.host.querySelectorAll<HTMLElement>('.unsave');
        (rest[Math.min(index, rest.length - 1)] ?? document.querySelector<HTMLElement>('.folder-back'))?.focus();
      },
      { injector: this.injector },
    );
    this.toast.undoable('Message unsaved.', async () => {
      const failed = await this.chatService.saveMessages([message.id], true);
      if (failed) {
        this.toast.error(failed);
      }
    });
  }

  private async load(before?: number) {
    const run = ++this.run;
    this.gone = [];
    this.loading.set(true);
    const page = await this.chatService.savedMessages(before);
    if (run !== this.run) {
      return;
    }
    this.loading.set(false);
    this.failed.set(!page);
    if (page) {
      const fresh = page.saved.filter((s) => !this.gone.some((left) => left(s)));
      this.saved.update((list) => (before ? [...(list ?? []), ...fresh] : fresh));
      this.chats.update((map) => new Map([...map, ...page.chats.map((c) => [c.id, c] as const)]));
      this.next.set(page.next);
    }
  }

  private follow(update: Update) {
    if (update.type === 'message.saved') {
      if (update.data.saved) {
        void this.load();
      } else {
        this.drop(update.data.messageIds);
      }
    } else if (update.type === 'message.hidden') {
      this.drop(update.data.messageIds);
    } else if (update.type === 'message.deleted') {
      this.drop([update.data.message.id]);
    } else if (update.type === 'message.edited') {
      const { message } = update.data;
      this.saved.update((list) => list?.map((s) => (s.message.id === message.id ? { ...s, message } : s)) ?? null);
    } else if (update.type === 'chat.state' || update.type === 'chat.removed') {
      const upTo = update.type === 'chat.state' ? update.data.me.clearedBeforeMessageId : Infinity;
      const { chatId } = update.data;
      this.remove((s) => s.message.chatId === chatId && s.message.id <= upTo);
    }
  }

  private drop(ids: number[]) {
    this.remove((s) => ids.includes(s.message.id));
  }

  private remove(left: (saved: SavedMessage) => boolean) {
    this.gone.push(left);
    this.saved.update((list) => list?.filter((s) => !left(s)) ?? null);
  }
}
