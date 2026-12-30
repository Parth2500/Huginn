import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { SavedMessage, Update } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { ChatService } from '../../services/chat.service';
import { SavedMessagesComponent } from './saved-messages.component';

const saved = (id: number, chatId = 1) =>
  ({ message: { id, chatId, text: `message ${id}`, createdAt: '2026-12-30T00:00:00Z', sender: null } }) as unknown as SavedMessage;

describe('SavedMessagesComponent: a page still on its way', () => {
  const applied = new Subject<Update>();
  let answer: (page: { saved: SavedMessage[]; chats: []; next: null }) => void;
  let fixture: ComponentFixture<SavedMessagesComponent>;
  const ids = () => fixture.componentInstance.saved()?.map((s) => s.message.id);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ChatService,
          useValue: { connection: signal('online'), applied, savedMessages: () => new Promise((done) => (answer = done)) },
        },
      ],
    });
    fixture = TestBed.createComponent(SavedMessagesComponent);
    fixture.componentRef.setInput('me', { Id: 1, username: 'maya' } as IUser);
    fixture.detectChanges();
  });

  it('leaves out what was unsaved or cleared meanwhile', async () => {
    applied.next({ type: 'message.saved', data: { messageIds: [5], saved: false } } as Update);
    applied.next({ type: 'chat.removed', data: { chatId: 2 } } as Update);
    answer({ saved: [saved(5), saved(4), saved(3, 2)], chats: [], next: null });
    await fixture.whenStable();
    expect(ids()).toEqual([4]);
  });
});
