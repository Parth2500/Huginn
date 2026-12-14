import { TestBed } from '@angular/core/testing';
import { CreateRoomComponent } from './create-room.component';

describe('CreateRoomComponent steps', () => {
  function setup() {
    const room = TestBed.runInInjectionContext(() => new CreateRoomComponent());
    let created = 0;
    let cancelled = 0;
    room.created.subscribe(() => created++);
    room.cancel.subscribe(() => cancelled++);
    return { room, created: () => created, cancelled: () => cancelled };
  }

  it('moves from people to name without creating, once two are picked', () => {
    const { room, created } = setup();
    room.toggle({ Id: 2, username: 'sam' });
    room.create();
    expect(room.step()).toBe('people');
    room.toggle({ Id: 3, username: 'tess' });
    room.create();
    expect(room.step()).toBe('name');
    expect(created()).toBe(0);
    room.back();
    expect(room.step()).toBe('people');
  });

  it('asks before discarding only when someone is picked', () => {
    const { room, cancelled } = setup();
    room.back();
    expect(cancelled()).toBe(1);
    room.toggle({ Id: 2, username: 'sam' });
    room.back();
    expect(room.confirmingDiscard()).toBe(true);
    expect(cancelled()).toBe(1);
  });
});
