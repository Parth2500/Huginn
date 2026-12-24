import { Chat } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { memberLine, searchChats } from './local-search';

const me: IUser = { Id: 1, username: 'me' };
const maya: IUser = { Id: 2, username: 'rao.m', displayName: 'Maya Rao' };
const mark: IUser = { Id: 3, username: 'mark' };
const sam: IUser = { Id: 4, username: 'sam' };
const tess: IUser = { Id: 5, username: 'tess' };

function chat(id: number, kind: string, members: IUser[], own = {}, title: string | null = null): Chat {
  return { id, kind, title, avatarUrl: null, members: [me, ...members], me: { status: 'active', ...own } } as unknown as Chat;
}

describe('searching the chats on this device', () => {
  const direct = [chat(1, 'direct', [maya]), chat(2, 'direct', [mark])];

  it('finds contacts by username or display name, usernames that start with it first', () => {
    expect(searchChats(direct, me, 'MA').contacts.map((u) => u.Id)).toEqual([3, 2]);
    expect(searchChats(direct, me, '').contacts).toEqual([]);
  });

  it('finds groups by name or by who is in them, but not by you', () => {
    const chats = [chat(3, 'group', [sam, tess], {}, 'Launch crew'), chat(4, 'group', [mark, tess], {}, 'Hiking')];
    expect(searchChats(chats, me, 'crew').groups).toEqual([{ id: 3, title: 'Launch crew', avatarUrl: null, members: 3 }]);
    expect(searchChats(chats, me, 'mark').groups.map((g) => g.id)).toEqual([4]);
    expect(searchChats(chats, me, 'me').groups).toEqual([]);
  });

  it('leaves out people you blocked and groups you left', () => {
    const chats = [chat(1, 'direct', [maya], { blocked: true }), chat(3, 'group', [maya, sam], { status: 'left' }, 'Maya’s')];
    expect(searchChats(chats, me, 'maya')).toEqual({ contacts: [], groups: [], people: [] });
  });

  it('names a group’s members, whoever matched first', () => {
    expect(memberLine(chat(3, 'group', [sam, tess, maya]), me, 'crew')).toBe('sam, tess, Maya Rao');
    expect(memberLine(chat(3, 'group', [sam, tess, mark, maya]), me, 'maya')).toBe('Maya Rao, sam, +2');
  });
});
