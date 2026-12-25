import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Chat } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from '../../../shared/avatar/avatar.component';
import { DisplayNamePipe } from '../../../shared/pipes/display-name.pipe';
import { contacts } from '../../helpers/chat-display';
import { watchPresence } from '../../helpers/presence';
import { WatchPresenceDirective } from '../../helpers/watch-presence.directive';
import { PeopleSearchComponent } from '../people-search/people-search.component';

/** Find anyone by username, or pick someone you already share a chat with. */
@Component({
  selector: 'app-contacts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, DisplayNamePipe, PeopleSearchComponent, WatchPresenceDirective],
  template: `
    <div class="find">
      <app-people-search placeholder="Search by name or username" actionLabel="Message" [excludeIds]="[me().Id]"
        [onlineIds]="onlineIds()" (pick)="pick.emit($event)">
        Anyone on Huginn can be found by username.
      </app-people-search>
    </div>
    @for (group of groups(); track group.title) {
      <h2>{{ group.title }}</h2>
      <ul [attr.aria-label]="group.title">
        @for (person of group.people; track person.Id) {
          <li>
            <button type="button" (click)="pick.emit(person)">
              <app-avatar [user]="person" [appWatchPresence]="person.Id" [online]="onlineIds().has(person.Id!)" />
              <span class="lines">
                <span class="name">{{ person | displayName }}</span>
                <span class="handle">&#64;{{ person.username }}</span>
              </span>
            </button>
          </li>
        } @empty {
          <li class="none">People you chat with appear here.</li>
        }
      </ul>
    }
  `,
  styleUrls: ['./contacts.component.scss'],
})
export class ContactsComponent {
  // shortcut: built from the chats loaded so far; ask the server once lists outgrow one page.
  readonly chats = input<Chat[]>([]);
  readonly me = input.required<IUser>();
  readonly onlineIds = input(new Set<number>());
  /** The People tab lists who is online first. */
  readonly byPresence = input(false);
  readonly pick = output<IUser>();
  private readonly people = computed(() => contacts(this.chats(), this.me()));
  readonly groups = computed(() => {
    const people = this.people();
    const online = this.byPresence() ? people.filter((p) => this.onlineIds().has(p.Id!)) : [];
    return online.length
      ? [
          { title: 'Online now', people: online },
          { title: 'Everyone', people: people.filter((p) => !online.includes(p)) },
        ].filter((group) => group.people.length)
      : [{ title: 'Your contacts', people }];
  });

  constructor() {
    // Sorting by presence needs everyone's, not only that of the rows in view.
    watchPresence(computed(() => (this.byPresence() ? this.people().map((p) => p.Id!) : [])));
  }
}
