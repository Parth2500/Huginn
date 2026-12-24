import { DatePipe, formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  LOCALE_ID,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { IUser } from 'src/app/models/user.interface';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { personName, plainText } from '../../helpers/chat-display';
import { MessageSearch } from '../../state/message-search';

/** Takes the chat header's place while searching in the chat (ux-design.md §3.8). */
@Component({
  selector: 'app-message-search-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, DatePipe],
  templateUrl: './message-search-bar.component.html',
  styleUrls: ['./message-search-bar.component.scss'],
})
export class MessageSearchBarComponent {
  readonly search = inject(MessageSearch);
  private readonly locale = inject(LOCALE_ID);

  readonly me = input<IUser>({});
  readonly listing = input(false);
  /** Older messages are already on their way (from the stream's own button). */
  readonly busy = input(false);
  readonly toggleList = output<void>();
  readonly older = output<void>();
  readonly close = output<void>();
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly listButton = viewChild.required<ElementRef<HTMLButtonElement>>('listButton');

  readonly atOldest = computed(() => this.search.index() >= this.search.matches().length - 1);
  readonly atNewest = computed(() => this.search.index() <= 0);

  /** The match being looked at, for screen readers: the highlight alone tells them nothing. */
  readonly spoken = computed(() => {
    const message = this.search.current();
    if (!message) {
      return '';
    }
    const who = message.sender?.Id === this.me().Id ? 'You' : personName(message.sender);
    const when = formatDate(message.createdAt, 'd MMMM, HH:mm', this.locale);
    const text = plainText(message.text ?? '').slice(0, 200);
    return `${this.search.index() + 1} of ${this.search.matches().length}. ${who}, ${when}: ${text}`;
  });

  focus() {
    this.field().nativeElement.select();
  }

  focusListButton() {
    this.listButton().nativeElement.focus();
  }

  onKeydown(event: KeyboardEvent) {
    if (event.isComposing) {
      return;
    }
    const older = event.key === 'ArrowUp' || (event.key === 'Enter' && !event.shiftKey);
    const newer = event.key === 'ArrowDown' || (event.key === 'Enter' && event.shiftKey);
    if (older || newer) {
      event.preventDefault();
      this.search.step(older ? 1 : -1);
    }
  }
}
