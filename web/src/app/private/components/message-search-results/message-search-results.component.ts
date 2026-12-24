import { formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  LOCALE_ID,
  afterRenderEffect,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { personName } from '../../helpers/chat-display';
import { snippet } from '../../helpers/message-search';
import { MessageSearch } from '../../state/message-search';

/** Enough to scan; a search that matches more needs another word, not a longer list. */
const SHOWN = 200;

/** Every match in the chat, newest first; choosing one jumps to it (ux-design.md §3.8). */
@Component({
  selector: 'app-message-search-results',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent],
  template: `
    <h2 class="visually-hidden">Search results</h2>
    @if (results().length) {
      <ol>
        @for (result of results(); track result.id) {
          <li>
            <button type="button" [attr.aria-current]="result.id === search.current()?.id ? 'true' : null" (click)="pick.emit(result.id)">
              <app-avatar [user]="result.sender" size="sm" />
              <span class="words">
                <span class="top"><span class="name">{{ result.name }}</span> <time [attr.datetime]="result.createdAt">{{ result.when }}</time></span>
                <span class="snippet">@for (chunk of result.snippet; track $index) {@if (chunk.hit) {<b>{{ chunk.text }}</b>} @else {{{ chunk.text }}}}</span>
              </span>
            </button>
          </li>
        }
      </ol>
      @if (search.matches().length > results().length) {
        <p>Showing the newest {{ results().length }} of {{ search.matches().length }}. Add a word to narrow it down.</p>
      }
    } @else {
      <p>{{ search.query() ? 'No results.' : 'Results appear here as you type.' }}</p>
    }
  `,
  styleUrls: ['./message-search-results.component.scss'],
  host: { role: 'region', 'aria-label': 'Search results' },
})
export class MessageSearchResultsComponent {
  readonly search = inject(MessageSearch);
  private readonly locale = inject(LOCALE_ID);

  readonly me = input<IUser>({});
  readonly pick = output<number>();

  readonly results = computed(() => {
    const query = this.search.query();
    const today = new Date();
    return !query
      ? []
      : this.search.matches().slice(0, SHOWN).map((message) => {
          const date = new Date(message.createdAt);
          const format =
            date.toDateString() === today.toDateString()
              ? 'HH:mm'
              : date.getFullYear() === today.getFullYear() ? 'd MMM' : 'd MMM y';
          return {
            id: message.id,
            sender: message.sender,
            name: message.sender?.Id === this.me().Id ? 'You' : personName(message.sender),
            createdAt: message.createdAt,
            when: formatDate(date, format, this.locale),
            snippet: snippet(message.text ?? '', query),
          };
        });
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterRenderEffect(() => {
      this.search.current();
      host.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    });
  }
}
