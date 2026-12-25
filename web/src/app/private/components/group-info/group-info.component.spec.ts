import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Chat } from 'src/app/models/chat.interface';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { ChatService } from '../../services/chat.service';
import { GroupInfoComponent } from './group-info.component';

describe('GroupInfoComponent', () => {
  const chat = {
    id: 4,
    kind: 'group',
    title: 'Crew',
    description: null,
    createdAt: '2026-12-25T00:00:00Z',
    members: [{ Id: 1, username: 'me', role: 'owner' }],
    me: { status: 'active', role: 'owner' },
    policies: { editInfo: 'admins', addMember: 'admins', send: 'all' },
  } as unknown as Chat;

  /** The dialog, with an action the server answers when the test says so. */
  function setup() {
    // jsdom has no modal dialogs, and nothing scrolls into view.
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    let answer!: (error: string | null) => void;
    const group = () => new Promise<string | null>((resolve) => (answer = resolve));
    const toast = { error: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        { provide: ChatService, useValue: { group } },
        { provide: ToastService, useValue: toast },
      ],
    });
    const fixture = TestBed.createComponent(GroupInfoComponent);
    fixture.componentRef.setInput('chat', chat);
    fixture.componentRef.setInput('me', { Id: 1 });
    fixture.detectChanges();
    return { fixture, toast, answer: (error: string | null) => answer(error) };
  }

  afterEach(() => vi.unstubAllGlobals());

  it('says a failure inside the dialog while it is open', async () => {
    const { fixture, toast, answer } = setup();
    const done = fixture.componentInstance.act('update');
    answer('No luck.');
    expect(await done).toBe(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.outcome.failed').textContent).toBe('No luck.');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows a toast for a failure that arrives after closing, and nothing for a success', async () => {
    const { fixture, toast, answer } = setup();
    const failing = fixture.componentInstance.act('update');
    fixture.destroy();
    answer('No luck.');
    expect(await failing).toBe(false);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('No luck.');

    const working = fixture.componentInstance.act('update');
    answer(null);
    expect(await working).toBe(true);
    expect(toast.error).toHaveBeenCalledOnce();
  });
});
