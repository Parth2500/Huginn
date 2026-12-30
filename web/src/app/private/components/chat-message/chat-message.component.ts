import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { isUnreadable, plainText, UNREADABLE } from '../../helpers/chat-display';
import { SearchQuery, markParts } from '../../helpers/message-search';
import { IUser } from 'src/app/models/user.interface';
import { MessageStatus, ShownMessage } from 'src/app/models/chat.interface';
import { NgClass, NgTemplateOutlet, DatePipe } from '@angular/common';
import { AvatarComponent } from '../../../shared/avatar/avatar.component';
import { IconComponent } from '../../../shared/icon/icon.component';
import { TonePipe } from '../../../shared/pipes/avatar.pipes';
import { ReactionBarComponent } from '../reaction-bar/reaction-bar.component';
import { ReactionChipsComponent } from '../reaction-chips/reaction-chips.component';
import { RichTextPipe } from '../../../shared/pipes/rich-text.pipe';
import { DisplayNamePipe } from '../../../shared/pipes/display-name.pipe';

const richText = new RichTextPipe();

@Component({
    selector: 'app-chat-message',
    host: { '[attr.data-message-id]': 'message().id ?? null' },
    templateUrl: './chat-message.component.html',
    styleUrls: ['./chat-message.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
    AvatarComponent,
    NgClass,
    IconComponent,
    DatePipe,
    TonePipe,
    NgTemplateOutlet,
    ReactionBarComponent,
    ReactionChipsComponent,
    DisplayNamePipe
],
})
export class ChatMessageComponent {
  readonly message = input.required<ShownMessage>();
  readonly own = input(false);
  /** First message of a run from the same person: shows their name. */
  readonly first = input(true);
  /** Last message of a run: carries the bubble tail and the avatar. */
  readonly last = input(true);
  readonly status = input<MessageStatus>(null);
  readonly fresh = input(false);
  /** Groups name and picture each sender; a direct chat has only one other person. */
  readonly showSender = input(true);
  readonly openSender = output<IUser>();
  /** Who's reading: tombstones say "You deleted this message" to the person who did. */
  readonly meId = input<number | undefined>();
  /** Selection mode (product-spec.md §3.6): a checkbox leads the message. */
  readonly selecting = input(false);
  readonly picked = input(false);
  /** Toggle this message's selection (a click in selection mode, or Ctrl/⌘+click). */
  readonly toggle = output<void>();
  /** A long-press on a touch screen: start selecting with this message. */
  readonly press = output<void>();
  /** A send the server refused: try again, or drop it. */
  readonly retry = output<void>();
  readonly discard = output<void>();
  /** "Not sent. Tap to see why." opens the reason and the choices. */
  readonly showWhy = signal(false);
  private pressTimer: ReturnType<typeof setTimeout> | undefined;

  /** The hover pill and ⋯ menu (ux-design.md §3.3): off while selecting or sending. */
  readonly actions = input(false);
  readonly canEdit = input(false);
  /** False where there's no composer to reply in. */
  readonly canReply = input(true);
  /** Your own stored message: Info is in its menu. */
  readonly canInfo = input(false);
  readonly info = output<void>();
  /** Someone else's stored message: Report is in its menu. */
  readonly canReport = input(false);
  readonly report = output<void>();
  /** Who wrote the message this one quotes: "You" or their name. */
  readonly quoteName = input('');
  /** Jumped to: the bubble flashes once. */
  readonly flash = input(false);
  /** What's being searched for, when this message matches it, and whether it's the current match. */
  readonly find = input<SearchQuery | null>(null);
  readonly found = input(false);
  readonly parts = computed(() => markParts(richText.transform(this.message().text), this.find()));
  readonly unreadable = computed(() => isUnreadable(this.message()));
  readonly unreadableText = UNREADABLE;
  readonly reply = output<void>();
  readonly edit = output<void>();
  readonly copy = output<void>();
  readonly select = output<void>();
  readonly remove = output<void>();
  /** Keep it for later, or stop keeping it. */
  readonly canSave = input(false);
  readonly save = output<void>();
  readonly jump = output<number>();
  readonly menuOpen = signal(false);

  /** Reactions (product-spec.md §10): the quick bar opens from the pill, chips show who reacted. */
  readonly canReact = input(false);
  readonly react = output<string | null>();
  readonly moreReactions = output<void>();
  readonly showReactions = output<void>();
  readonly reacting = signal(false);
  private readonly reactButton = viewChild<ElementRef<HTMLButtonElement>>('reactButton');
  private readonly bar = viewChild('bar', { read: ElementRef<HTMLElement> });
  readonly mine = computed(
    () => this.message().reactions?.find((r) => r.userIds.includes(this.meId()!))?.emoji ?? null,
  );

  toggleReacting() {
    this.menuOpen.set(false);
    this.reacting.set(!this.reacting());
    if (this.reacting()) {
      setTimeout(() => this.bar()?.nativeElement.querySelector('button')?.focus());
    }
  }

  closeReacting() {
    this.reacting.set(false);
    this.reactButton()?.nativeElement.focus();
  }

  /** A quoted message's words, without formatting markers. */
  readonly quoteText = computed(() => {
    const quote = this.message().replyTo;
    if (quote?.excerpt != null) {
      return plainText(quote.excerpt);
    }
    return this.unreadable() ? 'Message' : 'Deleted message';
  });

  choose(action: 'reply' | 'edit' | 'copy' | 'select' | 'remove' | 'info' | 'save' | 'report') {
    this.menuOpen.set(false);
    this[action].emit();
  }

  @HostListener('document:pointerdown', ['$event'])
  closeMenuOutside(event: PointerEvent) {
    if (this.menuOpen() && !(event.target as Element).closest('.msg-menu, .more')) {
      this.menuOpen.set(false);
    }
    if (this.reacting() && !(event.target as Element).closest('.react-pop, .react')) {
      this.reacting.set(false);
    }
  }

  readonly tombstone = computed(() => {
    const message = this.message();
    if (message.deletedById === this.meId() && message.deletedById !== null) {
      return 'You deleted this message';
    }
    if (message.deletedById !== null && message.deletedById !== message.sender?.Id) {
      return 'Deleted by an admin';
    }
    return 'This message was deleted';
  });

  onClick(event: MouseEvent) {
    if (this.selecting() || event.ctrlKey || event.metaKey) {
      event.preventDefault();
      this.toggle.emit();
    }
  }

  pressStart(event: PointerEvent) {
    if (event.pointerType === 'touch' && !this.selecting()) {
      this.pressTimer = setTimeout(() => this.press.emit(), 500);
    }
  }

  pressEnd() {
    clearTimeout(this.pressTimer);
  }

  emitSender() {
    const sender = this.message().sender;
    if (sender) {
      this.openSender.emit(sender);
    }
  }
}
