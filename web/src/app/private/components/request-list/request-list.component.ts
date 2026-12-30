import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { Chat } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { chatPartner, chatTitle, messageWords } from '../../helpers/chat-display';
import { RequestActionsComponent } from '../request-actions/request-actions.component';

/**
 * The Message requests folder (ux-design.md §2.5): a card for each sender. What they wrote stays
 * behind "Show message", so nobody has to read a stranger's words to deal with them.
 */
@Component({
  selector: 'app-request-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, RequestActionsComponent],
  templateUrl: './request-list.component.html',
  styleUrls: ['./request-list.component.scss'],
})
export class RequestListComponent {
  readonly requests = input.required<Chat[]>();
  readonly me = input.required<IUser>();
  readonly selectedChatId = input<number | undefined>();
  readonly open = output<Chat>();
  readonly accepted = output<Chat>();
  readonly removed = output<Chat>();

  /** Requests whose message is showing. */
  readonly shown = signal(new Set<number>());

  toggle(chatId: number) {
    this.shown.update((set) => {
      const copy = new Set(set);
      if (!copy.delete(chatId)) {
        copy.add(chatId);
      }
      return copy;
    });
  }

  person(chat: Chat) {
    return chatPartner(chat, this.me());
  }

  name(chat: Chat) {
    return chatTitle(chat, this.me());
  }

  message(chat: Chat) {
    const last = chat.lastMessage;
    return last?.deleted ? 'This message was deleted' : last ? messageWords(last) : '';
  }
}
