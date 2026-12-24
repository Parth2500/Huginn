import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { SearchAnswer } from 'src/app/models/search.interface';
import { SignOnToken } from 'src/app/public/services/iservices/sign-on.service.interface';
import { ChatSearchComponent } from './chat-search.component';

const people = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ Id: from + i, username: `ma${from + i}` }));
const found = (contacts: number, strangers: number, more = false): SearchAnswer => ({
  contacts: people(100, contacts),
  groups: [],
  people: people(200, strangers),
  hasMore: { contacts: false, groups: false, people: more },
});

describe('ChatSearchComponent', () => {
  let asked: { term: string; limit: number; reply: Subject<SearchAnswer> }[];

  beforeEach(() => {
    vi.useFakeTimers();
    asked = [];
    const search = (term: string, limit: number) => {
      const reply = new Subject<SearchAnswer>();
      asked.push({ term, limit, reply });
      return reply;
    };
    TestBed.configureTestingModule({ providers: [{ provide: SignOnToken, useValue: { search } }] });
  });
  afterEach(() => vi.useRealTimers());

  function setup() {
    const fixture = TestBed.createComponent(ChatSearchComponent);
    fixture.detectChanges();
    const box = fixture.componentInstance;
    const press = (key: string) => box.onKeydown(new KeyboardEvent('keydown', { key }));
    const type = (text: string) => {
      box.query.setValue(text);
      vi.advanceTimersByTime(200);
    };
    return { fixture, box, press, type, last: () => asked[asked.length - 1] };
  }

  it('moves through every group as one list, and wraps', () => {
    const { box, press, type, last } = setup();
    type('ma');
    last().reply.next(found(1, 1));
    expect(box.sections().map((s) => s.label)).toEqual(['Contacts', 'New people']);
    expect(box.active().key).toBe('person-100');
    press('ArrowDown');
    expect(box.active().key).toBe('person-200');
    press('ArrowDown');
    expect(box.active().key).toBe('person-100');
    press('ArrowUp');
    const opened: unknown[] = [];
    box.openPerson.subscribe((user) => opened.push(user.Id));
    press('Enter');
    expect(opened).toEqual([200]);
    expect(box.term()).toBe('');
  });

  it('asks for the rest with Show all, and carries on from the first new row', () => {
    const { box, press, type, last } = setup();
    type('ma');
    last().reply.next(found(0, 5, true));
    expect(box.summary()).toBe('5 or more new people.');
    press('ArrowUp');
    expect(box.active().key).toBe('more-people');
    press('Enter');
    expect(last()).toMatchObject({ term: 'ma', limit: 50 });
    last().reply.next(found(0, 7));
    expect(box.rows()).toHaveLength(7);
    expect(box.active().key).toBe('person-205');
    expect(box.summary()).toBe('7 new people.');
  });

  it('searches again when the text goes back to what it was before the pause', () => {
    const { box, type, last } = setup();
    type('ma');
    last().reply.next(found(1, 0));
    box.query.setValue('may');
    type('ma');
    expect(asked).toHaveLength(2);
    last().reply.next(found(1, 0));
    expect(box.searching()).toBe(false);
  });

  it('says so when the server can’t be reached, and tries again once connected', () => {
    const { fixture, box, type, last } = setup();
    fixture.componentRef.setInput('connected', false);
    fixture.detectChanges();
    type('ma');
    last().reply.error(new Error('offline'));
    expect(box.summary()).toBe("Couldn't search right now. Check your connection.");
    fixture.componentRef.setInput('connected', true);
    fixture.detectChanges();
    expect(asked).toHaveLength(2);
    last().reply.next(found(1, 0));
    expect(box.failed()).toBe(false);
    expect(box.rows()).toHaveLength(1);
  });

  it('offers Notes to self by name', () => {
    const { box, press, type, last } = setup();
    let opened = 0;
    box.openNotes.subscribe(() => opened++);
    type('notes');
    last().reply.next(found(0, 0));
    expect(box.sections()[0].label).toBe('Contacts');
    press('Enter');
    expect(opened).toBe(1);
  });
});
