import { TestBed } from '@angular/core/testing';
import { ChatMessage } from 'src/app/models/chat.interface';
import { LocalDb } from './local-db';
import { MessagesStore } from './messages.store';

const message = (change: Partial<ChatMessage> = {}) =>
  ({ id: 5, chatId: 1, text: 'hi', deleted: false, reactions: [], ...change }) as ChatMessage;

describe('MessagesStore: a changed message', () => {
  let store: MessagesStore;
  const shown = () => store.history(1)!.messages[0];

  beforeEach(() => {
    const nothing = async () => undefined;
    TestBed.configureTestingModule({
      providers: [
        { provide: LocalDb, useValue: { putMessages: nothing, setHasMore: nothing, replaceMessage: nothing } },
      ],
    });
    store = TestBed.inject(MessagesStore);
    store.applyLatest(1, [message({ reactions: [{ emoji: '👍', userIds: [7] }], saved: true })], false);
  });

  it('keeps the reactions and the star held here when it was edited', () => {
    store.replace(message({ text: 'hello' }));
    expect(shown().text).toBe('hello');
    expect(shown().saved).toBe(true);
    expect(shown().reactions).toEqual([{ emoji: '👍', userIds: [7] }]);
  });

  it('loses them when it was deleted for everyone', () => {
    store.replace(message({ text: null, deleted: true }));
    expect(shown().reactions).toEqual([]);
    expect(shown().saved).toBe(false);
  });
});
