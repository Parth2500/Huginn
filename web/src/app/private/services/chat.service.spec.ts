import { TestBed } from '@angular/core/testing';
import { Chat, ChatMessage } from 'src/app/models/chat.interface';
import { Encryption } from '../encryption/encryption.service';
import { ChatsStore } from '../state/chats.store';
import { MessagesStore } from '../state/messages.store';
import { ChatService } from './chat.service';
import { CustomSocketService } from './custom-socket.service';

describe('ChatService', () => {
  const sent: { event: string; data: object }[] = [];
  const message = { id: 5, chatId: 9, text: 'tpyo' } as ChatMessage;
  let known: Chat | undefined;
  let service: ChatService;

  beforeEach(() => {
    sent.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CustomSocketService,
          useValue: {
            on: () => undefined,
            ioSocket: { on: () => undefined, io: { on: () => undefined } },
            request: async (event: string, data: object) => {
              sent.push({ event, data });
              return { ok: true, message };
            },
          },
        },
        {
          provide: Encryption,
          useValue: {
            sealEdit: async () => ({ ciphertext: 'AAAA', epoch: 1 }),
            reveal: async (messages: ChatMessage[]) => messages,
          },
        },
        { provide: MessagesStore, useValue: { replace: () => undefined } },
        { provide: ChatsStore, useValue: { get: () => known, applyChanged: () => undefined } },
      ],
    });
    service = TestBed.inject(ChatService);
  });

  it('edits with plain words only where the chat is known to be plain', async () => {
    known = undefined;
    expect(await service.editMessage(message, 'typo')).toContain("Couldn't save");
    expect(sent).toEqual([]);

    known = { id: 9, mls: { groupId: 'g', epoch: 1 } } as Chat;
    expect(await service.editMessage(message, 'typo')).toBeNull();
    expect(sent.pop()).toEqual({ event: 'message.edit', data: { messageId: 5, ciphertext: 'AAAA', epoch: 1 } });

    known = { id: 9, mls: null } as Chat;
    expect(await service.editMessage(message, 'typo')).toBeNull();
    expect(sent.pop()).toEqual({ event: 'message.edit', data: { messageId: 5, text: 'typo' } });
  });
});
