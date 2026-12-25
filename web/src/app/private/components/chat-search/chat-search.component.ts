import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  DestroyRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Subject, catchError, debounceTime, filter, map, merge, of, switchMap, tap } from 'rxjs';
import { Chat } from 'src/app/models/chat.interface';
import { FoundGroup, SearchAnswer, SearchSection } from 'src/app/models/search.interface';
import { IUser } from 'src/app/models/user.interface';
import {
  ISignOnService,
  SignOnToken,
} from 'src/app/public/services/iservices/sign-on.service.interface';
import { memberLine, personMatches, searchChats } from '../../helpers/local-search';
import { IconComponent } from '../../../shared/icon/icon.component';
import { AvatarComponent } from '../../../shared/avatar/avatar.component';
import { DisplayNamePipe } from '../../../shared/pipes/display-name.pipe';
import { WatchPresenceDirective } from '../../helpers/watch-presence.directive';

/** How many of each group show before "Show all". */
const FEW = 5;
/** The most the server returns of each. */
const MOST = 50;

type Row = { key: string } & (
  | { kind: 'notes' }
  | { kind: 'person'; user: IUser }
  | { kind: 'group'; group: FoundGroup }
  | { kind: 'more'; section: SearchSection }
);

interface Section {
  name: SearchSection;
  label: string;
  rows: Row[];
  /** There are more than the rows show. */
  more: boolean;
}

/**
 * The sidebar's one search box: your contacts, your groups and new people, from the server
 * (product-spec.md §2.1). Picking a person opens a chat with them; nothing is created until the
 * first message.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-chat-search',
  templateUrl: './chat-search.component.html',
  styleUrls: ['./chat-search.component.scss'],
  host: { '[class.open]': '!!term()' },
  imports: [IconComponent, ReactiveFormsModule, AvatarComponent, DisplayNamePipe, WatchPresenceDirective],
})
export class ChatSearchComponent implements OnInit {
  private readonly signOnService = inject<ISignOnService>(SignOnToken);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly chats = input<Chat[]>([]);
  readonly me = input<IUser>({});
  readonly onlineIds = input<Set<number> | null>(null);
  /** Connected to the server: a search that failed runs again once it is. */
  readonly connected = input(true);
  /** One of your groups, by chat id; it may not be on this device yet. */
  readonly openGroup = output<number>();
  readonly openPerson = output<IUser>();
  readonly openNotes = output<void>();
  readonly activeChange = output<boolean>();
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');

  readonly most = MOST;
  readonly query = new FormControl<string>('', { nonNullable: true });
  readonly term = signal('');
  readonly searching = signal(false);
  readonly failed = signal(false);
  private readonly answer = signal<(SearchAnswer & { term: string; limit: number }) | null>(null);
  private readonly expanded = signal<ReadonlySet<SearchSection>>(new Set());
  /** "Show all" was picked, and its results are on their way. */
  private expanding: SearchSection | null = null;
  private readonly again = new Subject<void>();
  /** The highlighted row; the first one until you move, or when it's gone. */
  private readonly activeKey = signal<string | null>(null);

  private readonly current = computed(() => {
    const answer = this.answer();
    return answer?.term === this.term() ? answer : null;
  });
  private readonly local = computed(() => searchChats(this.chats(), this.me(), this.term()));

  private readonly notes = computed(() => {
    const needle = this.term().toLowerCase();
    return needle.length > 1 && 'notes to self'.includes(needle);
  });

  readonly sections = computed<Section[]>(() => {
    const term = this.term();
    if (!term) {
      return [];
    }
    const answer = this.current();
    // Until the server answers: what this device knows, and earlier new people who still match.
    const lists = answer ?? {
      ...this.local(),
      people: this.failed() ? [] : (this.answer()?.people ?? []).filter((user) => personMatches(user, term)),
    };
    const section = (name: SearchSection, label: string, all: Row[], first: Row[] = []): Section => {
      const open = this.expanded().has(name);
      const settled = !!answer || this.failed();
      const more = settled && ((!open && all.length > FEW) || !!answer?.hasMore[name]);
      const rows = [...first, ...(open ? all : all.slice(0, FEW))];
      return {
        name,
        label,
        more,
        rows: more && !open ? [...rows, { key: `more-${name}`, kind: 'more', section: name }] : rows,
      };
    };
    const person = (user: IUser): Row => ({ key: `person-${user.Id}`, kind: 'person', user });
    return [
      section('contacts', 'Contacts', lists.contacts.map(person), this.notes() ? [{ key: 'notes', kind: 'notes' }] : []),
      section('groups', 'Groups', lists.groups.map((group) => ({ key: `group-${group.id}`, kind: 'group', group }))),
      section('people', 'New people', lists.people.map(person)),
    ].filter((group) => group.rows.length > 0);
  });

  /** Every group as one list, for the arrow keys. */
  readonly rows = computed(() => this.sections().flatMap((section) => section.rows));
  readonly active = computed(() => {
    const rows = this.rows();
    return rows.find((row) => row.key === this.activeKey()) ?? rows[0];
  });

  /** What screen readers hear once the results settle. */
  readonly summary = computed(() => {
    if (!this.term() || this.searching()) {
      return '';
    }
    const sections = this.sections();
    const counts = sections.map(({ name, rows, more }) => {
      const count = rows.filter((row) => row.kind !== 'more').length;
      const noun = {
        contacts: count === 1 ? 'contact' : 'contacts',
        groups: count === 1 ? 'group' : 'groups',
        people: count === 1 ? 'new person' : 'new people',
      }[name];
      return `${count}${more ? ' or more' : ''} ${noun}`;
    });
    return [this.problem(), counts.length ? `${counts.join(', ')}.` : this.failed() ? '' : this.nothing()]
      .filter(Boolean)
      .join(' ');
  });

  readonly nothing = computed(() => `No chats or people match “${this.term()}”.`);

  readonly problem = computed(() => {
    if (!this.failed()) {
      return '';
    }
    return this.current() || !this.rows().length
      ? "Couldn't search right now. Check your connection."
      : "Couldn't reach the server. These are the chats on this device.";
  });

  constructor() {
    effect(() => {
      if (this.connected() && untracked(this.failed)) {
        untracked(() => this.retry());
      }
    });
  }

  ngOnInit(): void {
    const typed = this.query.valueChanges.pipe(
      map((value) => value.trim()),
      filter((value) => value !== this.term()),
      tap((value) => this.start(value)),
      debounceTime(200),
    );
    merge(typed, this.again)
      .pipe(
        switchMap(() => {
          const term = this.term();
          if (!term) {
            return of(null);
          }
          const limit = this.expanding || this.expanded().size ? MOST : FEW;
          return this.signOnService.search(term, limit).pipe(
            map((found) => ({ ...found, term, limit })),
            catchError(() => of(null)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((answer) => {
        // A newer search is on its way, or the box was cleared.
        if (!this.term() || (answer && answer.term !== this.term())) {
          return;
        }
        this.searching.set(false);
        this.failed.set(!answer);
        if (answer) {
          this.answer.set(answer);
          if (this.expanding) {
            this.expand(this.expanding);
          }
        }
        this.expanding = null;
      });
  }

  private start(term: string) {
    const wasActive = !!this.term();
    this.term.set(term);
    this.activeKey.set(null);
    this.expanded.set(new Set());
    this.expanding = null;
    this.searching.set(!!term);
    this.failed.set(false);
    if (!term) {
      this.answer.set(null);
    }
    if (wasActive !== !!term) {
      this.activeChange.emit(!!term);
    }
  }

  retry() {
    this.searching.set(true);
    this.failed.set(false);
    this.again.next();
  }

  /** "Show all": the rest of a group, fetched first if the server has more than we do. */
  private showAll(section: SearchSection) {
    const answer = this.current();
    if (answer ? answer.limit === MOST : this.failed()) {
      this.expand(section);
      return;
    }
    this.expanding = section;
    this.retry();
  }

  private expand(section: SearchSection) {
    const wasOnMore = this.active()?.key === `more-${section}`;
    this.expanded.update((open) => new Set(open).add(section));
    if (wasOnMore) {
      // Carry on from the first row that wasn't there before.
      const found = this.sections().find(({ name }) => name === section);
      const rows = found?.rows.filter((row) => row.kind !== 'notes') ?? [];
      this.activeKey.set((rows[FEW] ?? rows[rows.length - 1])?.key ?? null);
    }
  }

  groupLine(group: FoundGroup): string {
    const chat = this.chats().find(({ id }) => id === group.id);
    const names = chat ? memberLine(chat, this.me(), this.term()) : '';
    return names || `${group.members} ${group.members === 1 ? 'member' : 'members'}`;
  }

  focus() {
    this.input()?.nativeElement.focus();
  }

  clear() {
    this.query.setValue('');
  }

  highlight(row: Row) {
    this.activeKey.set(row.key);
  }

  onKeydown(event: KeyboardEvent) {
    if (event.isComposing) {
      return;
    }
    const active = this.active();
    if (event.key === 'Escape') {
      this.clear();
    } else if (!active) {
      return;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = this.rows();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.highlight(rows[(rows.indexOf(active) + step + rows.length) % rows.length]);
      this.revealActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.choose(active);
    }
  }

  private revealActive() {
    afterNextRender(
      () => this.host.nativeElement.querySelector('.result.active')?.scrollIntoView({ block: 'nearest' }),
      { injector: this.injector },
    );
  }

  choose(row: Row) {
    if (row.kind === 'more') {
      this.highlight(row);
      this.showAll(row.section);
      return;
    }
    if (row.kind === 'group') {
      this.openGroup.emit(row.group.id);
    } else if (row.kind === 'notes') {
      this.openNotes.emit();
    } else {
      this.openPerson.emit(row.user);
    }
    this.clear();
  }
}
