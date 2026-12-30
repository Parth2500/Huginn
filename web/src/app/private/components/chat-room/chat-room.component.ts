import { NgClass, SlicePipe, formatDate } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  LOCALE_ID,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import {
  ChatMessage,
  MessageStatus,
  OpenChat,
  ShownMessage,
} from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from '../../../shared/avatar/avatar.component';
import { IconComponent } from '../../../shared/icon/icon.component';
import { InitialsPipe, TonePipe } from '../../../shared/pipes/avatar.pipes';
import { DisplayNamePipe } from '../../../shared/pipes/display-name.pipe';
import { DevicePrefs } from 'src/app/core/device-prefs.service';
import { Encryption } from '../../encryption/encryption.service';
import { keepPresence, watchPresence } from '../../helpers/presence';
import { IS_MAC } from '../../helpers/shortcuts';
import {
  chatPartner,
  chatTitle,
  composerNotice,
  draftTarget,
  isRequest,
  isUnreadable,
  messageWords,
  personName,
  systemText,
} from '../../helpers/chat-display';
import { RequestActionsComponent } from '../request-actions/request-actions.component';
import { GroupInfoComponent } from '../group-info/group-info.component';
import { CallsService } from '../../services/calls.service';
import { ChatService, ConnectionState } from '../../services/chat.service';
import { MessagesStore } from '../../state/messages.store';
import { DraftsStore } from '../../state/drafts.store';
import { OutboxStore } from '../../state/outbox.store';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { ReportDialogComponent } from '../report-dialog/report-dialog.component';
import { EmojiPickerComponent } from '../emoji-picker/emoji-picker.component';
import { ReactionBarComponent } from '../reaction-bar/reaction-bar.component';
import { ReactionsDialogComponent } from '../reactions-dialog/reactions-dialog.component';
import { LoadFailedComponent } from 'src/app/shared/load-failed/load-failed.component';
import { MessageInfoComponent } from '../message-info/message-info.component';
import { MessageSearchBarComponent } from '../message-search-bar/message-search-bar.component';
import { MessageSearchResultsComponent } from '../message-search-results/message-search-results.component';
import { MessageSearch } from '../../state/message-search';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { ChatMessageComponent } from '../chat-message/chat-message.component';

/** How long after sending a message can be deleted for everyone (product-spec.md §3.4). */
const UNSEND_WINDOW_MS = 15 * 60 * 1000;
/** How many older pages to load, looking for a message to show. */
const JUMP_PAGES = 40;

/** Consecutive messages from one person within this window share a bubble group. */
const GROUP_WINDOW_MS = 5 * 60 * 1000;
/** Within this distance of the bottom, the stream follows new content. */
const PIN_THRESHOLD_PX = 160;
/** How long a "typing" ping keeps someone listed as typing. */
const TYPING_TTL_MS = 3500;
/** Minimum gap between our own typing pings. */
const TYPING_THROTTLE_MS = 2000;
/** How long a message that just arrived keeps its highlight. */
const FRESH_MS = 1000;

export type StreamRow =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'system'; key: string; label: string }
  | { kind: 'unread'; key: string; label: string }
  | {
      kind: 'message';
      key: string;
      message: ShownMessage;
      own: boolean;
      first: boolean;
      last: boolean;
      status: MessageStatus;
      fresh: boolean;
    };

@Component({
  selector: 'app-chat-room',
  templateUrl: './chat-room.component.html',
  styleUrls: ['./chat-room.component.scss', './chat-room-parts.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'onEscape($event)', '(document:keydown)': 'onShortcut($event)' },
  providers: [MessageSearch],
  imports: [
    GroupInfoComponent,
    RequestActionsComponent,
    ConfirmDialogComponent,
    EmojiPickerComponent,
    ReactionBarComponent,
    ReactionsDialogComponent,
    LoadFailedComponent,
    MessageInfoComponent,
    ReportDialogComponent,
    MessageSearchBarComponent,
    MessageSearchResultsComponent,
    IconComponent,
    AvatarComponent,
    NgClass,
    ChatMessageComponent,
    FormsModule,
    ReactiveFormsModule,
    SlicePipe,
    TonePipe,
    InitialsPipe,
    DisplayNamePipe,
  ],
})
export class ChatRoomComponent implements AfterViewInit {
  private readonly injector = inject(Injector);
  private readonly encryption = inject(Encryption);
  private chatService = inject(ChatService);
  readonly calls = inject(CallsService);
  private messagesStore = inject(MessagesStore);
  private outbox = inject(OutboxStore);
  private drafts = inject(DraftsStore);
  /** Where the composer's text is kept between visits: `c<chatId>` or `u<userId>`. */
  private draftKey: string | undefined;
  private locale = inject(LOCALE_ID);
  private toast = inject(ToastService);

  readonly chat = input.required<OpenChat>();
  readonly me = input<IUser>({});
  readonly connection = input<ConnectionState>('connecting');
  readonly onlineIds = input<Set<number>>(new Set());
  readonly back = output<void>();
  /** A message in this chat to show once it has loaded, chosen outside it. */
  readonly target = input<number | null>(null);
  readonly targetShown = output<void>();
  /** A name or photo was clicked: show that person's profile. */
  readonly openProfile = output<IUser>();
  private readonly messagesScroller = viewChild<ElementRef<HTMLElement>>('messages');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');

  chatMessage: FormControl<string | null> = new FormControl('');

  readonly chatId = computed(() => this.chat().id);
  /** Not saved yet: the chat is created when the first message is sent. */
  readonly isDraft = computed(() => this.chatId() === undefined);
  /** In a direct chat the other person stands in for the chat's avatar and name. */
  readonly partner = computed(() => chatPartner(this.chat(), this.me()));
  readonly title = computed(() => chatTitle(this.chat(), this.me()));
  /** The open group, saved on the server (groups are never drafts). */
  readonly group = computed(() => {
    const chat = this.chat();
    return chat.id !== undefined && chat.kind === 'group' ? chat : null;
  });
  readonly showingGroup = signal(false);
  /** Group info was opened to answer the people asking to join. */
  readonly reviewing = signal(false);
  /** Set when you can't write here; it replaces the composer. */
  readonly notice = computed(() => composerNotice(this.chat()));

  /** This chat, while it's a message request you haven't accepted. */
  readonly request = computed(() => {
    const chat = this.chat();
    return chat.id !== undefined && isRequest(chat) ? chat : null;
  });
  /** You wrote first, and they haven't accepted yet (ux-design.md §3.4). */
  readonly awaiting = computed(() => {
    const chat = this.chat();
    return chat.id !== undefined && !!chat.me.awaitingAcceptance;
  });
  /** You blocked the other person: Unblock takes the composer's place. */
  readonly blocked = computed(() => {
    const chat = this.chat();
    return chat.id !== undefined
      ? !!chat.me.blocked
      : this.chatService.blockedIds().has(this.partner()?.Id);
  });
  readonly unblocking = signal(false);
  /** There's a composer to reply or edit in. */
  readonly canWrite = computed(() => !this.request() && !this.blocked() && !this.notice());

  /** You can react wherever you're a member, also where only admins write. Not in encrypted chats yet. */
  readonly canReact = computed(() => {
    const chat = this.chat();
    return chat.id !== undefined && !chat.mls && chat.me.status === 'active' && !this.blocked();
  });

  readonly otherMembers = computed(() => this.chat().members.filter((u) => u.Id !== this.me().Id));
  readonly onlineOthers = computed(() =>
    this.otherMembers().filter((u) => this.onlineIds().has(u.Id!)),
  );

  /** Which conversation is open; changes only when the chat or the draft's person does. */
  private readonly conversation = computed(
    () => ({
      id: this.chatId(),
      partnerId: this.chat().kind !== 'group' ? draftTarget(this.chat(), this.me()) : undefined,
    }),
    { equal: (a, b) => a.id === b.id && a.partnerId === b.partnerId },
  );

  private readonly history = computed(() => this.messagesStore.history(this.chatId()));
  readonly loaded = computed(() => this.isDraft() || !!this.history()?.loaded);
  /** Older messages exist on the server: offer to load them. */
  readonly truncated = computed(() => this.loaded() && !!this.history()?.hasMore);

  /** This chat's sends still in the outbox, including a draft's first message. */
  private readonly pending = computed(() => {
    const id = this.chatId();
    const partnerId = this.chat().kind !== 'group' ? draftTarget(this.chat(), this.me()) : undefined;
    return this.outbox
      .entries()
      .filter(
        (e) =>
          (id !== undefined && e.chatId === id) ||
          (partnerId !== undefined && e.toUserId === partnerId),
      );
  });

  readonly rows = computed(() => this.buildRows());

  /** Selecting messages (product-spec.md §3.6): the composer becomes Copy and Delete. */
  readonly selecting = signal(false);
  readonly picked = signal(new Set<number>());
  readonly pickedMessages = computed(() =>
    (this.history()?.messages ?? []).filter((m) => this.picked().has(m.id)),
  );
  /** Everyone's delete: all yours and under 15 minutes old, or you run this group. */
  readonly canDeleteForAll = computed(() => {
    const chat = this.chat();
    const picked = this.pickedMessages().filter((m) => !m.deleted);
    if (picked.length === 0 || chat.kind === 'self') {
      return false;
    }
    if (chat.id !== undefined && chat.kind === 'group' && ['owner', 'admin'].includes(chat.me.role)) {
      return true;
    }
    const now = Date.now();
    return picked.every(
      (m) => m.sender?.Id === this.me().Id && now - Date.parse(m.createdAt) <= UNSEND_WINDOW_MS,
    );
  });
  readonly confirmingDelete = signal(false);
  readonly canSavePicked = computed(() => {
    const picked = this.pickedMessages();
    return !this.request() && picked.length > 0 && picked.every((m) => m.kind === 'text' && !m.deleted);
  });
  readonly allSaved = computed(() => this.pickedMessages().every((m) => m.saved));

  /** The composer is replying to a message, or editing one of yours (ux-design.md §3.4). */
  readonly replying = signal<ShownMessage | null>(null);
  readonly editing = signal<ChatMessage | null>(null);
  /** Message info, open in the drawer, and what gets focus back when it closes. */
  readonly infoFor = signal<ChatMessage | null>(null);
  private infoReturn: HTMLElement | null = null;
  /** The message being reported to the moderators. */
  readonly reporting = signal<ChatMessage | null>(null);
  /** The message the emoji picker, or the list of who reacted, is open for. */
  private readonly pickingId = signal<number | undefined>(undefined);
  private readonly reactionsId = signal<number | undefined>(undefined);
  readonly pickingFor = computed(() => {
    const message = this.stored(this.pickingId());
    return message && !message.deleted && this.canReact() ? message : undefined;
  });
  /** Closes itself when the last reaction goes. */
  readonly reactionsShown = computed(() => {
    const message = this.stored(this.reactionsId());
    return message?.reactions?.length ? message : undefined;
  });
  private reactionsReturn: HTMLElement | null = null;

  /** Search in this chat (ux-design.md §3.8): the bar replaces the header. */
  readonly search = inject(MessageSearch);
  readonly canCall = computed(() => !!this.partner() && !this.isDraft() && !this.request() && !this.blocked() && !this.awaiting() && !this.partner()?.deleted);
  readonly canSearch = computed(() => !this.isDraft() && !this.request());
  /** The results list: beside the messages on a wide screen, over them on a narrow one. */
  readonly listing = signal(false);
  private readonly wide = matchMedia('(min-width: 1200px)');
  private readonly searchBar = viewChild(MessageSearchBarComponent);
  private readonly searchButton = viewChild<ElementRef<HTMLButtonElement>>('searchButton');
  /** What the phone's back button closes before the chat itself. */
  readonly backLayers = computed(() => (this.search.active() ? 1 : 0) + (this.listing() ? 1 : 0));

  /** A quoted message that was jumped to, flashing once. */
  readonly flashId = signal<number | undefined>(undefined);
  readonly deleteFor = signal<'me' | 'all'>('me');

  /** Messages from others that arrived while the reader was scrolled up. */
  readonly unseen = signal(0);
  readonly loadingOlder = signal(false);
  /** Who is typing right now, by user id. */
  private readonly typing = signal(new Map<number, string>());
  private readonly freshIds = signal(new Set<number>());
  /**
   * Where your unread messages started when you opened the chat (product-spec.md §3.7). The
   * divider stays there until you leave, even though reading moves the real watermark.
   */
  private readonly unreadMark = signal<{ after: number; count: number } | null>(null);

  readonly membersLabel = computed(() => {
    const others = this.otherMembers().map((u) => personName(u));
    return others.length ? `Members: you, ${others.join(', ')}` : 'Members: only you';
  });

  /** "maya is typing…", "maya and sam are typing…", or "3 people are typing…". */
  readonly typingLabel = computed(() => {
    const names = [...this.typing().values()];
    if (names.length === 0) {
      return null;
    }
    if (names.length === 1) {
      return `${names[0]} is typing…`;
    }
    if (names.length === 2) {
      return `${names[0]} and ${names[1]} are typing…`;
    }
    return `${names.length} people are typing…`;
  });

  /** The other person's status or last seen, unless a request or a block hides it anyway. */
  private readonly presence = keepPresence(
    computed(() => (this.request() || this.blocked() ? undefined : this.partner()?.Id)),
  );

  /** What sends a message: Enter, or Ctrl/⌘ Enter when Enter starts a new line. */
  readonly enterToSend = inject(DevicePrefs).enterToSend;
  readonly modKey = IS_MAC ? '⌘' : 'Ctrl';

  readonly statusLine = computed(() => {
    if (this.chat().kind === 'self') {
      return 'Only you can see this';
    }
    const partner = this.partner();
    if (partner) {
      if (partner.deleted) {
        return 'This account no longer exists';
      }
      if (this.blocked()) {
        return 'Blocked';
      }
      if (this.request()) {
        return `@${partner.username} · Not in your contacts`;
      }
      const presence = this.presence();
      return presence ? `@${partner.username} · ${presence}` : `@${partner.username}`;
    }
    const others = this.otherMembers().length;
    const online = this.onlineOthers().length;
    const presence = online > 0 ? `${online} of ${others} others online` : `${others + 1} members`;
    const description = this.chat().description;
    return description ? `${description} · ${presence}` : presence;
  });

  private pinned = true;
  private resizeObserver?: ResizeObserver;
  private lastTypingSent = 0;
  private typingTimers = new Map<number, ReturnType<typeof setTimeout>>();
  /** Newest message id already on screen, to tell live arrivals from history. */
  private newestShown = 0;
  /** The view already jumped to the unread divider once. */
  private unreadScrolled = false;

  constructor() {
    const destroyRef = inject(DestroyRef);

    // "2 of 4 others online" counts everyone in the group.
    watchPresence(computed(() => (this.chat().kind === 'group' ? this.otherMembers().map((u) => u.Id!) : [])));

    // Opening a chat (and switching between chats) resets the view and asks for the latest page.
    // A draft becoming its real chat is the same conversation: the composer keeps its text.
    let previous: { id?: number; partnerId?: number } = {};
    effect((onCleanup) => {
      const { id, partnerId } = this.conversation();
      const sameConversation =
        (id !== undefined && id === previous.id) ||
        (partnerId !== undefined && partnerId === previous.partnerId);
      previous = { id, partnerId };
      const key = id !== undefined ? `c${id}` : `u${partnerId}`;
      if (sameConversation) {
        if (this.draftKey && this.draftKey !== key) {
          this.drafts.move(this.draftKey, key);
        }
      } else {
        untracked(() => {
          this.resetView();
          this.chatMessage.setValue(this.drafts.get(key));
          setTimeout(() => this.resizeComposer());
        });
      }
      this.draftKey = key;
      if (id === undefined) {
        return;
      }
      // Opening reads the message store; untracked, or every new message would re-run this
      // effect and reset the view (it did, in groups, until 1.4).
      untracked(() => void this.chatService.openChat(id));
      onCleanup(() => this.chatService.closeChat(id));
    });

    // Chosen from the saved messages: show it once the chat is there.
    effect(() => {
      const target = this.target();
      if (target !== null && this.loaded()) {
        untracked(() => {
          this.targetShown.emit();
          // After the opening scroll to the newest or first unread message.
          setTimeout(() => setTimeout(() => void this.jumpTo(target, 'instant')));
        });
      }
    });

    // Accepted while it's open: Accept has gone and the composer is in its place.
    let waiting: number | undefined;
    effect(() => {
      const requestId = this.request()?.id;
      if (waiting !== undefined && requestId === undefined && this.chatId() === waiting) {
        this.focusComposer();
      }
      waiting = requestId;
    });

    // New messages: follow them when at the bottom, otherwise count them; mark them read.
    effect(() => {
      const messages = this.history()?.messages ?? [];
      const pendingCount = this.pending().length;
      untracked(() => this.onStreamChanged(messages, pendingCount));
    });

    // The last reaction went: closed for good, or the next one would open the list again.
    effect(() => {
      if (this.reactionsId() !== undefined && !this.reactionsShown()) {
        untracked(() => this.closeReactions());
      }
    });

    // Show the match being looked at, once older pages have settled above it.
    let shown: number | undefined;
    effect(() => {
      const match = this.search.current()?.id;
      if (this.search.searchingOlder() || match === shown) {
        return;
      }
      shown = match;
      if (match !== undefined) {
        this.pinned = false;
        setTimeout(() => this.messageElement(match)?.scrollIntoView({ block: 'center' }));
      }
    });

    this.chatService.typing.pipe(takeUntilDestroyed()).subscribe(({ chatId, user }) => {
      if (chatId !== this.chatId() || user.Id === this.me().Id || this.blocked()) {
        return;
      }
      clearTimeout(this.typingTimers.get(user.Id));
      this.typingTimers.set(
        user.Id,
        setTimeout(() => this.stopTyping(user.Id), TYPING_TTL_MS),
      );
      this.typing.update((map) => new Map(map).set(user.Id, personName(user)));
    });

    const onVisible = () => {
      const id = this.chatId();
      if (document.visibilityState === 'visible' && id !== undefined) {
        this.chatService.markRead(id);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      this.clearTyping();
      this.resizeObserver?.disconnect();
    });
  }

  ngAfterViewInit() {
    const el = this.messagesScroller()?.nativeElement;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    // The composer growing (offline banner, multi-line draft) shrinks the stream; stay on the latest message.
    this.resizeObserver = new ResizeObserver(() => {
      if (this.pinned) {
        el.scrollTop = el.scrollHeight;
      }
    });
    this.resizeObserver.observe(el);
    if (el.firstElementChild) {
      this.resizeObserver.observe(el.firstElementChild);
    }
    // On wide screens the composer is ready for typing as soon as a chat opens.
    if (window.matchMedia('(min-width: 768px)').matches) {
      setTimeout(() => this.composer()?.nativeElement.focus());
    }
  }

  // ---- Reply, edit and the message menu -------------------------------------------------------

  readonly words = messageWords;

  /** Said only where new chats are encrypted: there, one that isn't may come as a surprise. */
  readonly unencrypted = computed(() => {
    const chat = this.chat();
    return this.encryption.encryptNew() && chat.id !== undefined && !chat.mls;
  });

  /** Your own text message, stored, and under 15 minutes old. */
  canEdit(message: ShownMessage): boolean {
    return (
      this.canWrite() &&
      message.id !== undefined &&
      message.kind !== 'system' &&
      !message.deleted &&
      message.text !== null &&
      message.sender?.Id === this.me().Id &&
      Date.now() - Date.parse(message.createdAt) <= UNSEND_WINDOW_MS
    );
  }

  closeGroup() {
    this.showingGroup.set(false);
    this.reviewing.set(false);
  }

  showInfo(message: ShownMessage) {
    const stored = this.history()?.messages.find((m) => m.id === message.id);
    if (stored) {
      this.infoReturn = document.activeElement as HTMLElement | null;
      this.endSelecting();
      this.infoFor.set(stored);
    }
  }

  closeInfo() {
    this.infoFor.set(null);
    this.infoReturn?.focus();
  }

  /** Saves messages for later; when all of them are saved already, takes them back. */
  async save(messages: ShownMessage[]) {
    const saved = !messages.every((m) => m.saved);
    const ids = messages.flatMap((m) => (m.id === undefined ? [] : [m.id]));
    this.endSelecting();
    const error = await this.chatService.saveMessages(ids, saved);
    if (error) {
      this.toast.error(error);
    } else {
      const what = ids.length === 1 ? 'Message' : `${ids.length} messages`;
      this.toast.show(saved ? `${what} saved.` : `${what} unsaved.`);
    }
  }

  /** Someone else's words, stored and readable here: there is something to show the moderators. */
  canReport(message: ShownMessage): boolean {
    const { id, text, sender } = message;
    return id !== undefined && !!text && !isUnreadable(message) && !!sender && !sender.deleted && sender.Id !== this.me().Id;
  }

  startReport(message: ShownMessage) {
    this.endSelecting();
    this.reporting.set(this.history()?.messages.find((m) => m.id === message.id) ?? null);
  }

  /** The menu that opened it is closed by now: back to that message's ⋯ button. */
  endReport() {
    const id = this.reporting()?.id;
    this.reporting.set(null);
    if (id !== undefined) {
      // Once the dialog is gone: nothing behind it can take focus before.
      afterNextRender(() => this.messageElement(id)?.querySelector<HTMLElement>('.more')?.focus(), {
        injector: this.injector,
      });
    }
  }

  private stored(messageId: number | undefined): ChatMessage | undefined {
    return messageId === undefined ? undefined : this.history()?.messages.find((m) => m.id === messageId);
  }

  myReaction(message: ShownMessage): string | null {
    return message.reactions?.find((r) => r.userIds.includes(this.me().Id!))?.emoji ?? null;
  }

  async react(message: ShownMessage, emoji: string | null) {
    this.closeReactions();
    this.endSelecting();
    if (message.id === undefined) {
      return;
    }
    const error = await this.chatService.react(message.id, emoji);
    if (error) {
      this.toast.error(error);
    }
  }

  openPicker(message: ShownMessage) {
    this.reactionsReturn = document.activeElement as HTMLElement | null;
    this.pickingId.set(message.id);
  }

  openReactions(message: ShownMessage) {
    this.reactionsReturn = document.activeElement as HTMLElement | null;
    this.reactionsId.set(message.id);
  }

  closeReactions() {
    if (this.pickingId() === undefined && this.reactionsId() === undefined) {
      return;
    }
    this.pickingId.set(undefined);
    this.reactionsId.set(undefined);
    const back = this.reactionsReturn;
    // The bar or chip it was opened from may have gone.
    setTimeout(() => back?.isConnected && back.focus());
  }

  /** "You", or the name of whoever wrote the quoted message. */
  quoteName(senderId: number | null | undefined): string {
    if (senderId === this.me().Id) {
      return 'You';
    }
    return personName(this.chat().members.find((m) => m.Id === senderId));
  }

  replyTo(message: ShownMessage) {
    this.endSelecting();
    this.editing.set(null);
    this.replying.set(message);
    this.focusComposer();
  }

  startEdit(message: ShownMessage) {
    const stored = this.history()?.messages.find((m) => m.id === message.id);
    if (!stored || !this.canEdit(stored)) {
      return;
    }
    this.endSelecting();
    this.replying.set(null);
    this.editing.set(stored);
    this.chatMessage.setValue(stored.text ?? '');
    this.focusComposer();
  }

  cancelCompose() {
    if (this.editing()) {
      this.chatMessage.setValue(this.draftKey ? this.drafts.get(this.draftKey) : '');
      setTimeout(() => this.resizeComposer());
    }
    this.replying.set(null);
    this.editing.set(null);
  }

  async copyText(message: ShownMessage) {
    try {
      await navigator.clipboard.writeText(message.text ?? '');
      this.toast.show('Copied.');
    } catch {
      this.toast.error("Couldn't copy. Your browser didn't allow it.");
    }
  }

  /** Delete… from the menu: the same dialog as selection, for one message. */
  removeOne(message: ShownMessage) {
    if (message.id !== undefined) {
      this.picked.set(new Set([message.id]));
      this.askDelete();
    }
  }

  cancelDelete() {
    this.confirmingDelete.set(false);
    if (!this.selecting()) {
      this.picked.set(new Set());
    }
  }

  /** Shows a quoted message: scrolls to it (loading older pages if needed) and flashes it. */
  async jumpTo(messageId: number, behavior: ScrollBehavior = 'smooth') {
    const find = () => this.messageElement(messageId);
    const chatId = this.chatId();
    const oldest = () => this.history()?.messages[0]?.id ?? 0;
    for (let page = 0; !find() && page < JUMP_PAGES && this.truncated() && oldest() > messageId; page++) {
      if (page === 2) {
        this.toast.show('Looking for that message…');
      }
      if (!(await this.loadOlder())) {
        break;
      }
      if (this.chatId() !== chatId) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    const target = find();
    if (!target) {
      this.toast.show("That message is too far back, or it's been deleted.");
      return;
    }
    this.pinned = false;
    target.scrollIntoView({ block: 'center', behavior });
    this.flashId.set(messageId);
    setTimeout(() => this.flashId.set(undefined), 700);
  }

  private messageElement(messageId: number) {
    return this.messagesScroller()?.nativeElement.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`);
  }

  // ---- Search in this chat --------------------------------------------------------------------

  openSearch() {
    const id = this.chatId();
    if (id === undefined || !this.canSearch()) {
      return;
    }
    this.endSelecting();
    if (!this.search.active()) {
      this.search.open(id);
      this.listing.set(this.wide.matches);
    }
    setTimeout(() => this.searchBar()?.focus());
  }

  closeSearch() {
    this.search.close();
    this.listing.set(false);
    this.onStreamScroll();
    setTimeout(() => this.searchButton()?.nativeElement.focus());
  }

  /** Closes the results list where it covers the messages, then the search. False when neither is open. */
  closeSearchLayer(): boolean {
    if (!this.search.active()) {
      return false;
    }
    if (this.listing() && !this.wide.matches) {
      this.hideList();
    } else {
      this.closeSearch();
    }
    return true;
  }

  pickResult(messageId: number) {
    this.search.pick(messageId);
    this.messageElement(messageId)?.scrollIntoView({ block: 'center' });
    if (!this.wide.matches) {
      this.hideList();
    }
  }

  private hideList() {
    this.listing.set(false);
    this.searchBar()?.focusListButton();
  }

  searchOlder() {
    void this.search.searchOlder(() => this.loadOlder());
  }

  /** Ctrl/⌘ F searches this chat; pressed again in the field, it's the browser's own search. */
  onShortcut(event: KeyboardEvent) {
    const modifier = /Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (!modifier || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') {
      return;
    }
    const inField = !!(event.target as Element).closest?.('app-message-search-bar input');
    if (inField || !this.canSearch() || document.querySelector('dialog[open], [role=dialog]')) {
      return;
    }
    event.preventDefault();
    this.openSearch();
  }

  private focusComposer() {
    setTimeout(() => {
      this.resizeComposer();
      this.composer()?.nativeElement.focus();
    });
  }

  async unblock() {
    const person = this.partner();
    if (person?.Id === undefined) {
      return;
    }
    this.unblocking.set(true);
    const error = await this.chatService.setBlocked(person.Id, false);
    this.unblocking.set(false);
    if (error) {
      this.toast.error(error);
    } else {
      this.toast.show(`You unblocked @${person.username}.`);
      this.focusComposer();
    }
  }

  get canSend(): boolean {
    return !!this.chatMessage.value?.trim();
  }

  sendMessage() {
    const text = this.chatMessage.value?.trim();
    if (!text) {
      return;
    }
    const editing = this.editing();
    if (editing) {
      this.editing.set(null);
      this.chatMessage.setValue(this.draftKey ? this.drafts.get(this.draftKey) : '');
      setTimeout(() => this.resizeComposer());
      if (text !== editing.text) {
        void this.chatService.editMessage(editing, text).then((error) => error && this.toast.error(error));
      }
      return;
    }
    const id = this.chatId();
    const partnerId = draftTarget(this.chat(), this.me());
    const quoted = this.replying();
    const replyTo =
      quoted?.id !== undefined
        ? { id: quoted.id, senderId: quoted.sender?.Id ?? null, excerpt: (quoted.text ?? '').slice(0, 140) }
        : undefined;
    this.replying.set(null);
    if (id !== undefined) {
      this.chatService.send({ chatId: id }, text, replyTo);
    } else if (partnerId !== undefined) {
      this.chatService.send({ toUserId: partnerId }, text);
    }
    this.chatMessage.reset('');
    if (this.draftKey) {
      this.drafts.set(this.draftKey, '');
    }
    this.resizeComposer();
    this.scrollToBottom(true);
  }

  onComposerInput() {
    this.resizeComposer();
    if (this.draftKey && !this.editing()) {
      this.drafts.set(this.draftKey, this.chatMessage.value ?? '');
    }
    const now = Date.now();
    const id = this.chatId();
    const alone = this.chat().kind === 'self';
    if (id !== undefined && !alone && this.chatMessage.value?.trim() && now - this.lastTypingSent > TYPING_THROTTLE_MS) {
      this.lastTypingSent = now;
      this.chatService.sendTyping(id);
    }
  }

  /** False when they couldn't be loaded. */
  async loadOlder(): Promise<boolean> {
    const id = this.chatId();
    if (this.loadingOlder() || id === undefined) {
      return false;
    }
    this.loadingOlder.set(true);
    const el = this.messagesScroller()?.nativeElement;
    const fromBottom = el ? el.scrollHeight - el.scrollTop : 0;
    const loaded = await this.chatService.loadOlder(id);
    if (this.chatId() !== id) {
      return loaded; // another chat is open now: its place on screen isn't ours to move
    }
    this.loadingOlder.set(false);
    // Keep the reader's place on screen as older messages appear above.
    setTimeout(() => {
      if (el) {
        el.scrollTop = el.scrollHeight - fromBottom;
      }
    });
    return loaded;
  }

  onComposerKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && (this.replying() || this.editing())) {
      event.preventDefault();
      event.stopPropagation();
      this.cancelCompose();
      return;
    }
    // ↑ in an empty composer edits your last message (ux-design.md §1.3).
    if (event.key === 'ArrowUp' && !event.altKey && !this.chatMessage.value && !this.editing()) {
      const last = [...(this.history()?.messages ?? [])].reverse().find((m) => m.sender?.Id === this.me().Id);
      if (last && this.canEdit(last)) {
        event.preventDefault();
        this.startEdit(last);
      }
      return;
    }
    const sends = this.enterToSend() ? !event.shiftKey : event.ctrlKey || event.metaKey;
    if (event.key === 'Enter' && sends && !event.isComposing) {
      event.preventDefault();
      this.sendMessage();
    }
  }

  resizeComposer() {
    const el = this.composer()?.nativeElement;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    // The height includes the border, scrollHeight doesn't: without it the box always scrolls.
    el.style.height = `${Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, 160)}px`;
  }

  onStreamScroll() {
    const el = this.messagesScroller()?.nativeElement;
    if (!el) {
      return;
    }
    // Looking at a search match: a new message mustn't scroll it away.
    this.pinned = !this.search.current() && el.scrollHeight - el.scrollTop - el.clientHeight < PIN_THRESHOLD_PX;
    if (this.pinned) {
      this.unseen.set(0);
    }
  }

  jumpToLatest() {
    this.unseen.set(0);
    this.scrollToBottom(true);
  }

  retrySend(message: ShownMessage) {
    if (message.clientMessageId) {
      this.chatService.retrySend(message.clientMessageId);
    }
  }

  discardSend(message: ShownMessage) {
    if (message.clientMessageId) {
      this.chatService.discardSend(message.clientMessageId);
    }
  }

  // ---- Selecting messages ---------------------------------------------------------------------

  startSelecting(messageId?: number) {
    if (this.request()) {
      return;
    }
    this.selecting.set(true);
    if (messageId !== undefined) {
      this.picked.set(new Set([messageId]));
    }
  }

  togglePick(messageId: number | undefined) {
    if (messageId === undefined) {
      return; // still sending: nothing to copy or delete yet
    }
    this.selecting.set(true);
    const next = new Set(this.picked());
    if (next.has(messageId)) {
      next.delete(messageId);
    } else {
      next.add(messageId);
    }
    this.picked.set(next);
    if (next.size === 0) {
      this.endSelecting();
    }
  }

  /** Esc leaves selection mode, then search, unless it's closing a dialog or menu inside them. */
  onEscape(event: Event) {
    if ((event.target as Element).closest('dialog, [role=dialog], [role=menu]')) {
      return;
    }
    if (this.selecting()) {
      this.endSelecting();
    } else {
      this.closeSearchLayer();
    }
  }

  endSelecting() {
    this.selecting.set(false);
    this.picked.set(new Set());
    this.confirmingDelete.set(false);
  }

  async call() {
    const error = await this.calls.start(this.partner()!);
    if (error) {
      this.toast.error(error);
    }
  }

  /** One message copies as its text; several as "Name, 14:05: text" lines. */
  async copyPicked() {
    const messages = this.pickedMessages().filter((m) => !m.deleted && m.text);
    const text =
      messages.length === 1
        ? messages[0].text!
        : messages
            .map((m) => `${m.sender?.Id === this.me().Id ? 'You' : personName(m.sender)}, ${this.timeLabel(m.createdAt)}: ${m.text}`)
            .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.toast.show(messages.length === 1 ? 'Copied.' : `${messages.length} messages copied.`);
    } catch {
      this.toast.error("Couldn't copy. Your browser didn't allow it.");
    }
    this.endSelecting();
  }

  askDelete() {
    this.deleteFor.set(this.canDeleteForAll() ? 'all' : 'me');
    this.confirmingDelete.set(true);
  }

  readonly deleteText = computed(() => {
    const count = this.pickedMessages().length;
    const title = count === 1 ? 'Delete message?' : `Delete ${count} messages?`;
    return { title, action: 'Delete' };
  });

  async confirmDelete() {
    const chatId = this.chatId();
    const ids = this.pickedMessages().map((m) => m.id);
    const scope = this.deleteFor();
    this.endSelecting();
    if (chatId === undefined || ids.length === 0) {
      return;
    }
    const error = await this.chatService.deleteMessages(chatId, ids, scope);
    if (error) {
      this.toast.error(error);
    }
  }

  private timeLabel(iso: string) {
    return formatDate(iso, 'HH:mm', this.locale);
  }

  private resetView() {
    this.endSelecting();
    this.search.close();
    this.listing.set(false);
    this.replying.set(null);
    this.editing.set(null);
    this.infoFor.set(null);
    this.reporting.set(null);
    this.pickingId.set(undefined);
    this.reactionsId.set(undefined);
    const chat = this.chat();
    this.unreadMark.set(
      chat.id !== undefined && chat.unreadCount > 0
        ? { after: chat.me.lastReadMessageId, count: chat.unreadCount }
        : null,
    );
    this.unseen.set(0);
    this.pinned = true;
    this.newestShown = 0;
    this.unreadScrolled = false;
    this.loadingOlder.set(false);
    this.freshIds.set(new Set());
    this.clearTyping();
    this.chatMessage.reset('');
  }

  private onStreamChanged(messages: ChatMessage[], pendingCount: number) {
    const newest = messages.at(-1);
    const id = this.chatId();
    if (!newest || newest.id <= this.newestShown) {
      if (pendingCount > 0) {
        this.scrollToBottom(true);
      }
      return;
    }
    const firstLoad = this.newestShown === 0;
    const arrived = messages.filter((m) => m.id > this.newestShown);
    this.newestShown = newest.id;
    const mark = this.unreadMark();
    // The device's copy may not hold the unread messages yet; scroll once they're here.
    const unreadHere =
      !!mark && !this.unreadScrolled && messages.some((m) => m.id > mark.after && m.kind !== 'system' && m.sender?.Id !== this.me().Id);
    if (unreadHere) {
      this.unreadScrolled = true;
      this.scrollToUnread();
    } else if (firstLoad) {
      this.scrollToBottom(true);
    } else {
      const fromOthers = arrived.filter((m) => m.sender?.Id !== this.me().Id);
      fromOthers.forEach((m) => {
        if (m.sender?.Id !== undefined) {
          this.stopTyping(m.sender.Id);
        }
      });
      this.markFresh(fromOthers.map((m) => m.id));
      const own = arrived.length > fromOthers.length;
      if (!this.pinned && !own) {
        this.unseen.update((n) => n + fromOthers.length);
      }
      this.scrollToBottom(own);
    }
    if (id !== undefined && document.visibilityState === 'visible') {
      this.chatService.markRead(id);
    }
  }

  private buildRows(): StreamRow[] {
    const meId = this.me().Id;
    // Notes to self have no ticks once stored; a note still waiting to send keeps its clock.
    const ticks = this.chat().kind !== 'self';
    const chat = this.chat();
    const receipts = chat.id !== undefined ? chat.receipts : { deliveredUpTo: 0, readUpTo: 0 };
    const tick = (id: number): MessageStatus =>
      id <= receipts.readUpTo ? 'read' : id <= receipts.deliveredUpTo ? 'delivered' : 'sent';
    const stalled = this.outbox.stalled();
    const fresh = this.freshIds();
    const entries: { message: ShownMessage; status: MessageStatus; key: string }[] = [
      ...(this.history()?.messages ?? []).map((m) => ({
        message: m as ShownMessage,
        status: ticks && !m.deleted && m.sender?.Id === meId ? tick(m.id) : null,
        key: `m${m.id}`,
      })),
      ...this.pending().map((p) => ({
        message: {
          text: p.text,
          sender: this.me(),
          createdAt: p.createdAt,
          deleted: false,
          clientMessageId: p.clientMessageId,
          failed: p.failed,
          replyTo: p.replyTo ?? null,
        },
        status: (p.failed ? 'failed' : stalled.has(p.clientMessageId) ? 'stalled' : 'pending') as MessageStatus,
        key: `p${p.clientMessageId}`,
      })),
    ];

    const rows: StreamRow[] = [];
    let lastDay = '';
    const mark = this.unreadMark();
    const firstUnread = mark
      ? entries.findIndex(
          (e) =>
            e.message.id !== undefined &&
            e.message.id > mark.after &&
            e.message.kind !== 'system' &&
            e.message.sender?.Id !== meId,
        )
      : -1;
    entries.forEach((entry, i) => {
      const date = new Date(entry.message.createdAt);
      const day = date.toDateString();
      if (day !== lastDay) {
        rows.push({ kind: 'day', key: `d${day}`, label: this.dayLabel(date) });
        lastDay = day;
      }
      if (i === firstUnread && mark) {
        const count = Math.max(
          mark.count,
          entries.filter(
            (e) =>
              e.message.id !== undefined &&
              e.message.id > mark.after &&
              e.message.kind !== 'system' &&
              e.message.sender?.Id !== meId,
          ).length,
        );
        rows.push({
          kind: 'unread',
          key: 'unread',
          label: count === 1 ? '1 unread message' : `${count} unread messages`,
        });
      }
      if (entry.message.kind === 'system') {
        rows.push({
          kind: 'system',
          key: entry.key,
          label: systemText(entry.message.system ?? null, this.me(), this.chat().members),
        });
        return;
      }
      const prev = entries[i - 1]?.message;
      const next = entries[i + 1]?.message;
      rows.push({
        kind: 'message',
        key: entry.key,
        message: entry.message,
        own: entry.message.sender?.Id === meId,
        first: !prev || !sameGroup(prev, entry.message),
        last: !next || !sameGroup(entry.message, next),
        status: entry.status,
        fresh: entry.message.id !== undefined && fresh.has(entry.message.id),
      });
    });
    return rows;
  }

  private markFresh(ids: number[]) {
    if (ids.length === 0) {
      return;
    }
    this.freshIds.update((set) => new Set([...set, ...ids]));
    setTimeout(
      () =>
        this.freshIds.update((set) => {
          const copy = new Set(set);
          ids.forEach((id) => copy.delete(id));
          return copy;
        }),
      FRESH_MS,
    );
  }

  private stopTyping(userId: number) {
    clearTimeout(this.typingTimers.get(userId));
    this.typingTimers.delete(userId);
    if (this.typing().has(userId)) {
      this.typing.update((map) => {
        const copy = new Map(map);
        copy.delete(userId);
        return copy;
      });
    }
  }

  private clearTyping() {
    this.typingTimers.forEach((timer) => clearTimeout(timer));
    this.typingTimers.clear();
    this.typing.set(new Map());
  }

  private dayLabel(date: Date): string {
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) {
      return 'Today';
    }
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    const format = date.getFullYear() === today.getFullYear() ? 'EEEE, d MMMM' : 'd MMMM y';
    return formatDate(date, format, this.locale);
  }

  /** Opens on the first unread message, with its divider a third of the way down (ux §3.5). */
  private scrollToUnread() {
    setTimeout(() => {
      const scroller = this.messagesScroller()?.nativeElement;
      const divider = scroller?.querySelector<HTMLElement>('.unread-divider');
      if (!scroller || !divider) {
        this.scrollToBottom(true);
        return;
      }
      scroller.scrollTop = divider.offsetTop - scroller.clientHeight / 3;
      this.pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < PIN_THRESHOLD_PX;
    });
  }

  /** Follows new messages unless the reader has scrolled up to read history. */
  private scrollToBottom(force: boolean) {
    if (!force && !this.pinned) {
      return;
    }
    this.pinned = true;
    this.unseen.set(0);
    setTimeout(() => {
      const target = this.messagesScroller()?.nativeElement;
      if (target) {
        target.scrollTop = target.scrollHeight;
      }
    });
  }
}

function sameGroup(a: ShownMessage, b: ShownMessage): boolean {
  if (a.kind === 'system' || b.kind === 'system') {
    return false;
  }
  const gap = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return (
    a.sender?.Id === b.sender?.Id &&
    gap < GROUP_WINDOW_MS &&
    new Date(a.createdAt).toDateString() === new Date(b.createdAt).toDateString()
  );
}
