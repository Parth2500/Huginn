import { TestBed } from '@angular/core/testing';
import { DraftsStore } from './drafts.store';
import { LocalDb } from './local-db';

describe('DraftsStore', () => {
  let drafts: DraftsStore;
  let saved: object[];

  beforeEach(() => {
    saved = [];
    TestBed.configureTestingModule({
      providers: [{ provide: LocalDb, useValue: { setDrafts: async (all: object) => void saved.push(all) } }],
    });
    drafts = TestBed.inject(DraftsStore);
  });

  it('keeps text per conversation and forgets blank text', () => {
    drafts.set('c1', 'half written');
    drafts.set('c2', '   ');
    expect(drafts.get('c1')).toBe('half written');
    expect(drafts.drafts().has('c2')).toBe(false);
    drafts.set('c1', '');
    expect(drafts.drafts().size).toBe(0);
  });

  it('takes a sent draft off the device at once, and saves the last words when the page goes', () => {
    drafts.set('c1', 'half');
    expect(saved).toEqual([]);
    dispatchEvent(new Event('pagehide'));
    expect(saved).toEqual([{ c1: 'half' }]);
    drafts.set('c1', '');
    expect(saved.at(-1)).toEqual({});
    dispatchEvent(new Event('pagehide'));
    expect(saved).toHaveLength(2);
  });

  it("follows a draft chat when it becomes a real one", () => {
    drafts.set('u7', 'first words');
    drafts.move('u7', 'c42');
    expect(drafts.get('u7')).toBe('');
    expect(drafts.get('c42')).toBe('first words');
  });
});
