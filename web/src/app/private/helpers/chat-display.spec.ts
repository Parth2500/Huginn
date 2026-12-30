import { CallEnd, Chat, SystemEvent } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { byActivity, byListOrder, chatPartner, contacts, chatTitle, composerNotice, draftTarget, isHidden, isMuted, mutedForever, personName, plainText, systemText, withUpdatedUser } from './chat-display';

const me: IUser = { Id: 1, username: 'maya' };
const sam: IUser = { Id: 2, username: 'sam', displayName: 'Sam Rivera' };

function makeChat(overrides: Partial<Chat>): Chat {
  return {
    id: 9,
    kind: 'direct',
    title: null,
    description: null,
    avatarUrl: null,
    createdAt: '2026-10-20T10:00:00Z',
    lastActivityAt: '2026-10-20T10:00:00Z',
    members: [
      { ...me, role: 'member' },
      { ...sam, role: 'member' },
    ],
    lastMessage: null,
    unreadCount: 0,
    receipts: { deliveredUpTo: 0, readUpTo: 0 },
    me: {
      role: 'member',
      status: 'active',
      pinnedAt: null,
      pinOrder: null,
      archivedAt: null,
      mutedUntil: null,
      markedUnread: false,
      lastDeliveredMessageId: 0,
      lastReadMessageId: 0,
      clearedBeforeMessageId: 0,
      hiddenAt: null,
  blocked: false,
  awaitingAcceptance: false,
    },
    policies: { editInfo: 'admins', addMember: 'admins', send: 'all' },
    ...overrides,
  };
}

describe('chat display helpers', () => {
  const direct = makeChat({});
  const group = makeChat({ id: 10, kind: 'group', title: 'Launch crew' });

  it('titles a direct chat with the other person, and a group with its name', () => {
    expect(chatPartner(direct, me)?.Id).toBe(2);
    expect(chatTitle(direct, me)).toBe('Sam Rivera');
    expect(chatPartner(group, me)).toBeUndefined();
    expect(chatTitle(group, me)).toBe('Launch crew');
  });

  it('titles a draft with the person it will be with', () => {
    const draft = { kind: 'direct' as const, title: null, description: null, members: [me, sam] };
    expect(chatTitle(draft, me)).toBe('Sam Rivera');
  });

  it('titles Notes to self, and sends its first note to you', () => {
    const notes = makeChat({ kind: 'self', members: [{ ...me, role: 'owner' }] });
    expect(chatTitle(notes, me)).toBe('Notes to self');
    expect(chatPartner(notes, me)).toBeUndefined();
    expect(draftTarget(notes, me)).toBe(1);
    expect(draftTarget(direct, me)).toBe(2);
  });

  it('drops formatting markers from previews', () => {
    expect(plainText('Ship *today*, `npm run build`')).toBe('Ship today, npm run build');
  });

  it('words system messages for the reader', () => {
    const event = { type: 'group.created' as const, actorId: 2, title: 'Launch crew' };
    expect(systemText(event, me, [me, sam])).toBe('Sam Rivera created the group “Launch crew”');
    expect(systemText({ ...event, actorId: 1 }, me, [me, sam])).toBe('You created the group “Launch crew”');
  });

  it('falls back from display name to username', () => {
    expect(personName({ username: 'tess' })).toBe('tess');
    expect(personName(undefined)).toBe('Someone');
  });

  it('applies a profile update to members and the last message', () => {
    const withLast = makeChat({
      lastMessage: {
        id: 1,
        chatId: 9,
        clientMessageId: null,
        sender: sam,
        kind: 'text',
        text: 'hi',
        system: null,
        replyTo: null,
        createdAt: '2026-10-20T10:00:00Z',
        editedAt: null,
        deleted: false,
        deletedById: null,
      },
    });
    const updated = withUpdatedUser(withLast, { Id: 2, displayName: 'Sam R.' });
    expect(updated.members[1].displayName).toBe('Sam R.');
    expect(updated.lastMessage?.sender?.displayName).toBe('Sam R.');
    expect(withLast.members[1].displayName).toBe('Sam Rivera');
  });

  it('orders by newest activity, then by id', () => {
    const older = makeChat({ id: 1, lastActivityAt: '2026-10-20T09:00:00Z' });
    const newer = makeChat({ id: 2, lastActivityAt: '2026-10-20T11:00:00Z' });
    const tie = makeChat({ id: 3, lastActivityAt: '2026-10-20T11:00:00Z' });
    expect([older, newer, tie].sort(byActivity).map((c) => c.id)).toEqual([3, 2, 1]);
  });
});

describe('chat list order and mute', () => {
  const at = (id: number, lastActivityAt: string, pinOrder: number | null = null) =>
    makeChat({
      id,
      lastActivityAt,
      me: { ...makeChat({}).me, pinnedAt: pinOrder ? '2026-10-20T00:00:00Z' : null, pinOrder },
    });

  it('puts pinned chats first in pin order, then the rest by activity', () => {
    const chats = [
      at(1, '2026-10-21T10:00:00Z'),
      at(2, '2026-10-01T10:00:00Z', 2),
      at(3, '2026-10-21T12:00:00Z'),
      at(4, '2026-09-01T10:00:00Z', 1),
    ];
    expect(chats.sort(byListOrder).map((c) => c.id)).toEqual([4, 2, 3, 1]);
  });

  it('knows when a mute has run out, and when it is for always', () => {
    const now = Date.parse('2026-10-21T12:00:00Z');
    const mutedUntil = (value: string | null) => makeChat({ me: { ...makeChat({}).me, mutedUntil: value } });
    expect(isMuted(mutedUntil('2026-10-21T13:00:00Z'), now)).toBe(true);
    expect(isMuted(mutedUntil('2026-10-21T11:00:00Z'), now)).toBe(false);
    expect(isMuted(mutedUntil(null), now)).toBe(false);
    expect(mutedForever(mutedUntil('9999-12-31T00:00:00Z'))).toBe(true);
    expect(mutedForever(mutedUntil('2026-10-21T13:00:00Z'))).toBe(false);
  });

  it('hides a deleted chat until something newer arrives', () => {
    const deleted = (lastActivityAt: string) =>
      makeChat({ lastActivityAt, me: { ...makeChat({}).me, hiddenAt: '2026-10-21T12:00:00Z' } });
    expect(isHidden(deleted('2026-10-21T11:00:00Z'))).toBe(true);
    expect(isHidden(deleted('2026-10-21T12:00:00Z'))).toBe(true);
    expect(isHidden(deleted('2026-10-21T12:00:01Z'))).toBe(false);
    expect(isHidden(makeChat({}))).toBe(false);
  });
});

describe('group lines and limits', () => {
  const group = (status: string, role: string, send = 'all') =>
    ({ id: 1, kind: 'group', me: { status, role }, policies: { send } }) as unknown as Chat;

  it('words an event for its reader, naming people who have gone', () => {
    const event = { type: 'group.removed', actorId: 1, userId: 2, names: { 2: 'Sam' } } as const;
    expect(systemText(event, { Id: 1 }, [])).toBe('You removed Sam');
    expect(systemText(event, { Id: 2 }, [{ Id: 1, username: 'maya' }])).toBe('maya removed you');
    expect(systemText({ type: 'group.joined', actorId: 2, names: { 2: 'Sam' } }, { Id: 1 }, [])).toBe('Sam joined with an invite link');
  });

  it('says why you cannot write', () => {
    expect(composerNotice(group('active', 'member'))).toBeNull();
    expect(composerNotice(group('active', 'member', 'admins'))).toBe('Only admins can send messages.');
    expect(composerNotice(group('active', 'admin', 'admins'))).toBeNull();
    expect(composerNotice(group('removed', 'member'))).toBe('You were removed from this group.');
  });
});

describe('call history lines', () => {
  const call = (reason: CallEnd, seconds = 0, callerId = 1) =>
    systemText({ type: 'call.ended', callId: 'c1', actorId: callerId, callerId, reason, seconds }, me, [me, sam]);

  it('says how long a call was', () => {
    expect(call('completed')).toBe('Call · 0:00');
    expect(call('completed', 7)).toBe('Call · 0:07');
    expect(call('completed', 245)).toBe('Call · 4:05');
    expect(call('completed', 3725)).toBe('Call · 1:02:05');
  });

  it('says how an unanswered call ended, the same for both people', () => {
    for (const caller of [1, 2]) {
      expect(call('missed', 0, caller)).toBe('Missed call');
      expect(call('declined', 0, caller)).toBe('Declined call');
      expect(call('failed', 12, caller)).toBe('Call dropped');
    }
  });

  it('never shows a blank line for an event it does not know', () => {
    const later = { type: 'poll.closed', actorId: 2 } as unknown as SystemEvent;
    expect(systemText(later, me, [me, sam])).toBe('Something changed in this chat');
  });
});

describe('contacts', () => {
  it('lists each person you share a chat with once, by name, without you', () => {
    const zed: IUser = { Id: 3, username: 'zed', displayName: 'Ana Zed' };
    const chats = [
      makeChat({}),
      makeChat({ id: 10, kind: 'group', members: [{ ...me, role: 'owner' }, { ...sam, role: 'member' }, { ...zed, role: 'member' }] }),
    ];
    expect(contacts(chats, me).map((u) => u.username)).toEqual(['zed', 'sam']);
  });

  it('leaves out someone who deleted their account, and closes the chat with them', () => {
    const gone = { ...sam, displayName: 'Deleted account', deleted: true as const };
    const chat = makeChat({ members: [{ ...me, role: 'member' }, { ...gone, role: 'member' }] });
    expect(contacts([chat], me)).toEqual([]);
    expect(chatTitle(chat, me)).toBe('Deleted account');
    expect(composerNotice(chat)).toBe('This person deleted their account.');
  });
});
