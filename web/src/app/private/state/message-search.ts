import { Injectable, computed, inject, signal } from '@angular/core';
import { ChatMessage } from 'src/app/models/chat.interface';
import { searchMessages, searchQuery } from '../helpers/message-search';
import { MessagesStore } from './messages.store';

/** How many pages one "Search older messages" reads before it stops to ask again. */
const OLDER_PAGES = 10;

/**
 * Search in the open chat (product-spec.md §3.9). It runs over the messages this device holds,
 * so it works offline and never sends what you look for. Provided by the chat pane.
 */
@Injectable()
export class MessageSearch {
  private readonly store = inject(MessagesStore);
  private readonly chatId = signal<number | undefined>(undefined);
  private readonly history = computed(() => this.store.history(this.chatId()));

  readonly active = computed(() => this.chatId() !== undefined);
  readonly term = signal('');
  readonly query = computed(() => searchQuery(this.term()));
  /** Newest first. Edits, deletions and new messages change it as they arrive. */
  readonly matches = computed(() => searchMessages(this.history()?.messages ?? [], this.query()));
  readonly matchIds = computed(() => new Set(this.matches().map((m) => m.id)));
  /** False until the device's copy of the chat has been read. */
  readonly ready = computed(() => {
    const history = this.history();
    return !!history && (history.loaded || history.messages.length > 0);
  });
  /** Older messages exist beyond the ones searched. */
  readonly hasOlder = computed(() => this.history()?.hasMore ?? false);
  /** When the oldest message searched was sent. */
  readonly since = computed(() => this.history()?.messages[0]?.createdAt);

  private readonly picked = signal<number | undefined>(undefined);
  /**
   * The match being looked at, kept by id so that arrivals don't move it. If it's deleted, the
   * next older match takes its place.
   */
  readonly index = computed(() => {
    const picked = this.picked();
    const matches = this.matches();
    if (picked === undefined || matches.length === 0) {
      return matches.length ? 0 : -1;
    }
    const at = matches.findIndex((m) => m.id <= picked);
    return at === -1 ? matches.length - 1 : at;
  });
  readonly current = computed<ChatMessage | undefined>(() => this.matches()[this.index()]);

  readonly searchingOlder = signal(false);
  readonly olderFailed = signal(false);

  open(chatId: number) {
    this.close();
    this.chatId.set(chatId);
  }

  close() {
    this.chatId.set(undefined);
    this.find('');
  }

  /** Looks for something else, starting from the newest match. */
  find(term: string) {
    this.term.set(term);
    this.picked.set(undefined);
    this.olderFailed.set(false);
  }

  pick(messageId: number) {
    this.picked.set(messageId);
  }

  /** ↑ goes to an older match (1), ↓ to a newer one (-1). */
  step(by: 1 | -1) {
    const next = this.matches()[this.index() + by];
    if (next) {
      this.picked.set(next.id);
    }
  }

  /** Reads further back until something new matches, a page at a time with `loadPage`. */
  async searchOlder(loadPage: () => Promise<boolean>) {
    if (this.searchingOlder()) {
      return;
    }
    const chatId = this.chatId();
    const term = this.term();
    // Stay on the match being looked at, even if a new one arrives meanwhile.
    this.picked.set(this.current()?.id);
    const before = this.matches().at(-1)?.id;
    this.olderFailed.set(false);
    this.searchingOlder.set(true);
    for (let page = 0; page < OLDER_PAGES && this.hasOlder(); page++) {
      const loaded = await loadPage();
      if (this.chatId() !== chatId || this.term() !== term) {
        break;
      }
      if (!loaded) {
        this.olderFailed.set(true);
        break;
      }
      if (this.matches().at(-1)?.id !== before) {
        break;
      }
    }
    this.searchingOlder.set(false);
  }
}
