import { Chat } from 'src/app/models/chat.interface';
import { SearchLists } from 'src/app/models/search.interface';
import { IUser } from 'src/app/models/user.interface';
import { contacts, personName } from './chat-display';

/** Text the way the server compares it. */
const key = (text: string | null | undefined) => (text ?? '').normalize('NFKC').toLowerCase();

export function personMatches(user: IUser, term: string): boolean {
  const needle = key(term);
  return key(user.username).includes(needle) || key(user.displayName).includes(needle);
}

/**
 * What the chats on this device can answer, by the server's rules (`ChatsService.search`): shown
 * while the server answers, and instead of it when it can't be reached. Never has new people.
 */
export function searchChats(chats: Chat[], me: IUser, term: string): SearchLists {
  const needle = key(term);
  if (!needle) {
    return { contacts: [], groups: [], people: [] };
  }
  const active = chats.filter((chat) => chat.me.status === 'active');
  const blocked = new Set(
    active.filter((chat) => chat.me.blocked).flatMap((chat) => chat.members.map((user) => user.Id)),
  );
  const startsWith = (user: IUser) => key(user.username).startsWith(needle);
  return {
    contacts: contacts(active, me)
      .filter((user) => !blocked.has(user.Id) && personMatches(user, term))
      .sort(
        (a, b) =>
          Number(startsWith(b)) - Number(startsWith(a)) || key(a.username).localeCompare(key(b.username)),
      ),
    groups: active
      .filter(
        (chat) =>
          chat.kind === 'group' &&
          (key(chat.title).includes(needle) ||
            chat.members.some((user) => user.Id !== me.Id && personMatches(user, term))),
      )
      .map(({ id, title, avatarUrl, members }) => ({ id, title, avatarUrl, members: members.length })),
    people: [],
  };
}

/** Who else is in a group, "Maya, Sam, +3", with whoever the search matched first. */
export function memberLine(chat: Chat, me: IUser, term: string): string {
  const others = chat.members.filter((user) => user.Id !== me.Id);
  const matching = others.filter((user) => personMatches(user, term));
  const names = [...matching, ...others.filter((user) => !matching.includes(user))].map(personName);
  return names.length > 3 ? `${names.slice(0, 2).join(', ')}, +${names.length - 2}` : names.join(', ');
}
