import { CallEnd, Chat, ChatMessage, OpenChat, SystemEvent } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { RichTextPipe } from 'src/app/shared/pipes/rich-text.pipe';

const richText = new RichTextPipe();

/** Message text without its formatting markers, for one-line previews. */
export function plainText(text: string): string {
  return richText.transform(text).map((part) => part.text).join('');
}

export const UNREADABLE = "Couldn't decrypt this message";

/** An encrypted message this browser has no words for. */
export const isUnreadable = (message: Pick<ChatMessage, 'ciphertext'>) => message.ciphertext != null;

/**
 * `message`, with the words this device already shows for it if it came without. An answer from the
 * server can overtake the update that decrypts what's in it.
 */
export function keepWords(message: ChatMessage, known: ChatMessage | null | undefined): ChatMessage {
  return known?.id === message.id && isUnreadable(message) && !message.deleted && known.text !== null
    ? { ...message, text: known.text, replyTo: known.replyTo, ciphertext: null }
    : message;
}

/** What a message says, on one line and without formatting markers. */
export function messageWords(message: Pick<ChatMessage, 'text' | 'ciphertext'>): string {
  return isUnreadable(message) ? UNREADABLE : plainText(message.text ?? '');
}

/** The other person in a direct chat, or undefined for a group. */
export function chatPartner(chat: OpenChat | undefined | null, me: IUser): IUser | undefined {
  if (!chat || chat.kind !== 'direct') {
    return undefined;
  }
  return chat.members.find((u) => u.Id !== me.Id);
}

/** Everyone you share a chat with, once each, by name (decisions.md: contacts aren't saved). */
export function contacts(chats: Chat[], me: IUser): IUser[] {
  const found = new Map<number, IUser>();
  for (const chat of chats) {
    for (const user of chat.members) {
      if (user.Id !== undefined && user.Id !== me.Id && !user.deleted) {
        found.set(user.Id, user);
      }
    }
  }
  return [...found.values()].sort((a, b) => personName(a).localeCompare(personName(b)));
}

/** A person's shown name: their display name, or their username. */
export function personName(user: IUser | undefined | null): string {
  return user?.displayName || user?.username || 'Someone';
}

/** Who a draft's first message goes to: the other person, or you for Notes to self. */
export function draftTarget(chat: OpenChat, me: IUser): number | undefined {
  return chat.kind === 'self' ? me.Id : chatPartner(chat, me)?.Id;
}

/** A direct chat is titled with the other person's name; a group with its own name. */
export function chatTitle(chat: OpenChat | undefined | null, me: IUser): string {
  if (chat?.kind === 'self') {
    return 'Notes to self';
  }
  const partner = chatPartner(chat, me);
  return partner ? personName(partner) : chat?.title ?? 'Chat';
}

/** Returns the chat with any copy of `user` replaced by the updated profile. */
export function withUpdatedUser(chat: Chat, user: IUser): Chat {
  const members = chat.members.map((u) => (u.Id === user.Id ? { ...u, ...user } : u));
  const last = chat.lastMessage;
  const lastMessage = last ? withUpdatedSender(last, user) : last;
  return { ...chat, members, lastMessage };
}

export function withUpdatedSender(message: ChatMessage, user: IUser): ChatMessage {
  return message.sender?.Id === user.Id
    ? { ...message, sender: { ...message.sender, ...user } }
    : message;
}

/** How much of a quoted message a reply carries (as on the server). */
const EXCERPT_LENGTH = 140;

/**
 * `message` after `changed` was edited or deleted: itself, a reply quoting it, or neither. This
 * version goes to everyone alike, so what only you may see, such as a reaction someone who blocked
 * you doesn't know of, comes from the copy held here.
 */
export function requoted(message: ChatMessage, changed: ChatMessage): ChatMessage {
  if (message.id === changed.id) {
    return changed.deleted ? { ...changed, saved: false } : { ...message, ...changed, reactions: message.reactions };
  }
  // Words that can't be decrypted leave the quote as its sender wrote it.
  return message.replyTo?.id === changed.id && (changed.deleted || !isUnreadable(changed))
    ? {
        ...message,
        replyTo: { ...message.replyTo, excerpt: changed.deleted ? null : (changed.text ?? '').slice(0, EXCERPT_LENGTH) },
      }
    : message;
}

const UNKNOWN_EVENT = 'Something changed in this chat';

/** A system message in words, for this reader: "You created the group “Launch crew”". */
export function systemText(event: SystemEvent | null, me: IUser, members: IUser[]): string {
  if (!event) {
    return UNKNOWN_EVENT;
  }
  const name = (id: number) => {
    const member = members.find((m) => m.Id === id);
    return member ? personName(member) : (event.names?.[id] ?? 'Someone');
  };
  const actor = event.actorId === me.Id ? 'You' : name(event.actorId);
  const object = (id: number) => (id === me.Id ? 'you' : name(id));
  switch (event.type) {
    case 'group.created':
      return `${actor} created the group “${event.title}”`;
    case 'group.renamed':
      return `${actor} renamed the group to “${event.title}”`;
    case 'group.description':
      return `${actor} changed the group description`;
    case 'group.photo':
      return `${actor} changed the group photo`;
    case 'group.setting': {
      const what = {
        editInfo: 'who can edit group info',
        addMember: 'who can add members',
        send: 'who can send messages',
      }[event.setting];
      return `${actor} changed ${what} to ${event.value === 'all' ? 'All members' : 'Only admins'}`;
    }
    case 'group.added':
      return `${actor} added ${event.userIds.map(object).join(', ')}`;
    case 'group.joined':
      return `${actor} joined with an invite link`;
    case 'group.removed':
      return `${actor} removed ${object(event.userId)}`;
    case 'group.role': {
      const role = { owner: 'the owner', admin: 'an admin', member: 'a member' }[event.role];
      return `${actor} made ${object(event.userId)} ${role}`;
    }
    case 'group.left':
      return `${actor} left`;
    case 'call.ended':
      return callText(event.reason, event.seconds);
    default:
      return UNKNOWN_EVENT; // from a server newer than this page
  }
}

/** A call in the chat's history, worded as on Android and the same for both people. */
function callText(reason: CallEnd, seconds: number): string {
  switch (reason) {
    case 'completed':
      return `Call · ${callLength(seconds || 0)}`;
    case 'declined':
      return 'Declined call';
    case 'missed':
      return 'Missed call';
    default:
      return 'Call dropped';
  }
}

/** "0:07", "4:05", "1:02:05". */
export function callLength(total: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = two(total % 60);
  return hours ? `${hours}:${two(minutes)}:${seconds}` : `${minutes}:${seconds}`;
}

/** Newest activity first; ties broken by id so the order is stable. */
export function byActivity(a: Chat, b: Chat): number {
  const diff = Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
  return diff !== 0 ? diff : b.id - a.id;
}

/** Muted right now (mutes end on their own when their time runs out). */
export function isMuted(chat: Chat, now = Date.now()): boolean {
  return !!chat.me.mutedUntil && new Date(chat.me.mutedUntil).getTime() > now;
}

/** Deleted from your list, and nothing has arrived since (the server's rule for the list). */
export function isHidden(chat: Chat): boolean {
  return !!chat.me.hiddenAt && Date.parse(chat.lastActivityAt) <= Date.parse(chat.me.hiddenAt);
}

/** A first message from someone you share no chat with, waiting for you to accept it. */
export function isRequest(chat: OpenChat): boolean {
  return chat.id !== undefined && chat.me.status === 'request';
}

/** "Always" is stored as the year 9999. */
export function mutedForever(chat: Chat): boolean {
  return !!chat.me.mutedUntil && new Date(chat.me.mutedUntil).getUTCFullYear() >= 9999;
}

/** The main list's order: pinned chats first, in the order they were pinned, then by activity. */
export function byListOrder(a: Chat, b: Chat): number {
  const pa = a.me.pinnedAt ? (a.me.pinOrder ?? 0) : null;
  const pb = b.me.pinnedAt ? (b.me.pinOrder ?? 0) : null;
  if (pa !== null || pb !== null) {
    if (pa === null) {
      return 1;
    }
    if (pb === null) {
      return -1;
    }
    return pa - pb;
  }
  return byActivity(a, b);
}

/** Why you can't write here, or null when you can. Mirrors the server's rules. */
export function composerNotice(chat: OpenChat): string | null {
  if (chat.kind === 'direct' && (chat.members as IUser[]).some((m) => m.deleted)) {
    return 'This person deleted their account.';
  }
  if (chat.id === undefined || chat.kind !== 'group') {
    return null;
  }
  if (chat.me.status === 'left') {
    return 'You left this group.';
  }
  if (chat.me.status === 'removed') {
    return 'You were removed from this group.';
  }
  return chat.policies.send === 'admins' && chat.me.role === 'member'
    ? 'Only admins can send messages.'
    : null;
}
