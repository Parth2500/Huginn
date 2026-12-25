import { TestBed } from '@angular/core/testing';
import { ChatMessage } from 'src/app/models/chat.interface';
import { MessageSearch } from './message-search';
import { MessagesStore } from './messages.store';

const message = (id: number, text: string) =>
  ({ id, chatId: 1, text, kind: 'text', deleted: false, createdAt: '2026-12-01T10:00:00Z' }) as ChatMessage;

describe('MessageSearch', () => {
  let store: MessagesStore;
  let search: MessageSearch;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [MessageSearch] });
    store = TestBed.inject(MessagesStore);
    search = TestBed.inject(MessageSearch);
    store.applyLatest(1, [message(10, 'tea'), message(11, 'milk'), message(12, 'tea'), message(13, 'tea')], true);
    search.open(1);
    search.find('tea');
  });

  it('starts at the newest match and stops at both ends', () => {
    expect(search.current()?.id).toBe(13);
    search.step(-1);
    expect(search.current()?.id).toBe(13);
    [1, 2, 3].forEach(() => search.step(1));
    expect(search.current()?.id).toBe(10);
  });

  it('stays on its match when a message arrives, and moves to an older one when it goes', () => {
    search.step(1);
    store.add(message(14, 'more tea'));
    expect([search.current()?.id, search.index()]).toEqual([12, 2]);
    store.remove(1, [12]);
    expect(search.current()?.id).toBe(10);
    store.remove(1, [10]);
    expect(search.current()?.id).toBe(13);
    store.clearUpTo(1, 14);
    expect(search.current()).toBeUndefined();
  });

  it('reads older pages until something new matches', async () => {
    let oldest = 10;
    let pages = 0;
    const loadPage = async () => {
      pages++;
      oldest--;
      store.applyOlder(1, [message(oldest, oldest === 7 ? 'old tea' : 'water')], true);
      return true;
    };
    await search.searchOlder(loadPage);
    expect(pages).toBe(3);
    expect(search.matches().map((m) => m.id)).toEqual([13, 12, 10, 7]);
    expect(search.current()?.id).toBe(13);
    expect(search.searchingOlder()).toBe(false);
  });

  it('stops at the start of the chat, when loading fails, and when the search changes', async () => {
    await search.searchOlder(async () => false);
    expect(search.olderFailed()).toBe(true);

    let pages = 0;
    await search.searchOlder(async () => {
      pages++;
      search.find('milk');
      return true;
    });
    expect([pages, search.olderFailed()]).toEqual([1, false]);

    await search.searchOlder(async () => {
      pages++;
      store.applyOlder(1, [message(1, 'water')], false);
      return true;
    });
    expect([pages, search.hasOlder()]).toEqual([2, false]);
  });
});
