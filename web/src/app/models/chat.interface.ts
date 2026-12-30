import { IUser } from './user.interface';

/**
 * Realtime protocol v1, as the API sends it (api/src/chat/chat.types.ts). Dates arrive as ISO
 * strings over the socket and stay strings here.
 */
export const PROTOCOL_VERSION = 1;

export type ChatKind = 'self' | 'direct' | 'group';
export type MemberRole = 'owner' | 'admin' | 'member';
export type GroupPolicy = 'all' | 'admins';

export type CallEnd = 'completed' | 'declined' | 'missed' | 'failed';

/** What a system message records; each client words it for its reader (product-spec.md §3.10). */
export type SystemEvent = {
  actorId: number;
  /** Display names at the time, for people who have since left. */
  names?: Record<number, string>;
} & (
  | { type: 'group.created'; title: string }
  | { type: 'group.renamed'; title: string }
  | { type: 'group.description' }
  | { type: 'group.photo' }
  | { type: 'group.setting'; setting: 'editInfo' | 'addMember' | 'send'; value: GroupPolicy }
  | { type: 'group.added'; userIds: number[] }
  /** Came in through an invite link. */
  | { type: 'group.joined' }
  | { type: 'group.removed'; userId: number }
  | { type: 'group.role'; userId: number; role: MemberRole }
  | { type: 'group.left' }
  /** A finished call; `seconds` is how long it lasted once answered. */
  | { type: 'call.ended'; callId: string; callerId: number; reason: CallEnd; seconds: number }
);

/** One emoji on a message and who chose it, in the order they did. */
export interface Reaction {
  emoji: string;
  userIds: number[];
}

export interface ChatMessage {
  id: number;
  chatId: number;
  clientMessageId: string | null;
  sender: IUser | null;
  kind: 'text' | 'system';
  /** Null once deleted for everyone, for system messages, and when it couldn't be decrypted. */
  text: string | null;
  /** An encrypted message as the server sends it. Null here once its text is known. */
  ciphertext?: string | null;
  /** Set on system messages only. */
  system: SystemEvent | null;
  replyTo: { id: number; senderId: number | null; excerpt: string | null } | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** Who deleted it for everyone: the sender, or a group admin. */
  deletedById: number | null;
  /** Missing on messages this device kept from before reactions. */
  reactions?: Reaction[];
  /** You saved it for later. Missing where the server sent everyone the same copy. */
  saved?: boolean;
}

/** One of your saved messages (`saved.list`). */
export interface SavedMessage {
  savedAt: string;
  message: ChatMessage;
}

/** A one-to-one audio call, as the server keeps it. */
export interface Call {
  id: number;
  chatId: number;
  callerId: number;
  calleeId: number;
  state: 'ringing' | 'active' | 'ended';
}

/** One line of your call history. */
export interface PastCall {
  id: number;
  chatId: number;
  person: IUser;
  way: 'out' | 'in' | 'missed';
  at: string;
  seconds: number;
}

/** The tick on your own message (product-spec.md §3.1). */
export type MessageStatus = 'pending' | 'stalled' | 'failed' | 'sent' | 'delivered' | 'read' | null;

/** What a bubble shows: a stored message, or one still in the outbox. */
export interface ShownMessage {
  id?: number;
  text: string | null;
  ciphertext?: string | null;
  sender: IUser | null;
  createdAt: string;
  deleted: boolean;
  deletedById?: number | null;
  kind?: 'text' | 'system';
  system?: SystemEvent | null;
  editedAt?: string | null;
  reactions?: Reaction[];
  saved?: boolean;
  replyTo?: { id: number; senderId: number | null; excerpt: string | null } | null;
  /** Still in the outbox: its key there, and why the server refused it, if it did. */
  clientMessageId?: string | null;
  failed?: string;
}

export interface ChatMember extends IUser {
  role: MemberRole;
}

/** Your own state in a chat; nobody else sees it. */
export interface MyChatState {
  role: MemberRole;
  status: 'active' | 'request' | 'left' | 'removed';
  pinnedAt: string | null;
  pinOrder: number | null;
  archivedAt: string | null;
  mutedUntil: string | null;
  markedUnread: boolean;
  lastDeliveredMessageId: number;
  lastReadMessageId: number;
  clearedBeforeMessageId: number;
  /** Deleted from your list at this time; a newer message brings the chat back. */
  hiddenAt: string | null;
  /** Direct chats: you blocked the other person. */
  blocked: boolean;
  /** Direct chats: the other person hasn't accepted your message request yet. */
  awaitingAcceptance: boolean;
}

/**
 * Your messages up to `deliveredUpTo` reached every other member (✓✓); up to `readUpTo`, every
 * other member read them. In a direct chat, read stays 0 unless both of you share receipts.
 */
export interface Receipts {
  deliveredUpTo: number;
  readUpTo: number;
}

/** One member's line in message info (dates are ISO strings). */
export interface MessageInfoEntry {
  user: IUser;
  delivered: boolean;
  deliveredAt: string | null;
  /** False when they read it but don't share read receipts. */
  read: boolean;
  readAt: string | null;
}

/** How long a mute lasts; `null` unmutes. */
export type MuteFor = '8h' | '1w' | 'always' | null;

/** One change to your own state in chats (`chat.state`); exactly one field. */
export type ChatStateChange =
  | { pin: boolean }
  | { archive: boolean }
  | { mute: MuteFor }
  | { unread: boolean }
  | { clear: true }
  | { delete: true }
  /** Accepts a message request: the chat moves to your main list. */
  | { accept: true };

export interface ChatStateResult {
  chatId: number;
  me: MyChatState;
  unreadCount: number;
}

export interface Chat {
  id: number;
  kind: ChatKind;
  title: string | null;
  description: string | null;
  avatarUrl: string | null;
  createdAt: string;
  lastActivityAt: string;
  members: ChatMember[];
  lastMessage: ChatMessage | null;
  unreadCount: number;
  me: MyChatState;
  /** How far every other member has received and read: the ticks on your messages. */
  receipts: Receipts;
  policies: { editInfo: GroupPolicy; addMember: GroupPolicy; send: GroupPolicy };
  /** Set when the chat is encrypted: its MLS group and that group's epoch at the time. */
  mls?: { groupId: string; epoch: number } | null;
  /** People waiting to join by invite link, if you may let them in. Missing in older copies. */
  joinRequests?: number;
}

/** How long an invite link works; null is until it's revoked. */
export type InviteExpiry = '1d' | '7d' | '30d';

/** A group's invite link, for its admins (product-spec.md §4.9). */
export interface GroupInvite {
  id: number;
  code: string;
  createdAt: string;
  expiresAt: string | null;
  needsApproval: boolean;
  joins: number;
}

export interface JoinRequest {
  user: IUser;
  createdAt: string;
}

/** What an invite link leads to, and where you stand. */
export interface InvitePreview {
  chatId: number;
  title: string;
  avatarUrl: string | null;
  memberCount: number;
  needsApproval: boolean;
  state: 'open' | 'waiting' | 'declined' | 'member' | 'full';
}

/** A direct chat (or your Notes to self) that doesn't exist yet: the first message creates it. */
export interface DraftChat {
  id?: undefined;
  kind: 'direct' | 'self';
  title: null;
  description: null;
  members: IUser[];
}

/** What the chat pane can show: a saved chat or a draft. */
export type OpenChat = Chat | DraftChat;

export type Update =
  | { seq: number; type: 'chat.new'; data: { chat: Chat } }
  | { seq: number; type: 'chat.removed'; data: { chatId: number } }
  | { seq: number; type: 'message.new'; data: { message: ChatMessage } }
  | { seq: number; type: 'chat.state'; data: { chatId: number; me: MyChatState; unreadCount: number } }
  | { seq: number; type: 'receipt'; data: { chatId: number } & Receipts }
  | { seq: number; type: 'message.edited'; data: { message: ChatMessage } }
  | { seq: number; type: 'message.deleted'; data: { message: ChatMessage } }
  | { seq: number; type: 'message.reactions'; data: { chatId: number; messageId: number; reactions: Reaction[] } }
  | { seq: number; type: 'message.saved'; data: { chatId: number; messageIds: number[]; saved: boolean } }
  | { seq: number; type: 'message.hidden'; data: { chatId: number; messageIds: number[] } }
  /** These devices of yours were added to an encrypted chat. */
  | { seq: number; type: 'mls.welcome'; data: { chatId: number; deviceIds: number[] } }
  /** An encrypted chat's keys moved on from `epoch`. */
  | {
      seq: number;
      type: 'mls.commit';
      data: { chatId: number; epoch: number; deviceId: number; requestId: string; commit: string };
    };

/** `retryAfter` (seconds) comes with a refusal for going too fast: the same request may work then. */
export type Ack<T> = ({ ok: true } & T) | { ok: false; error: string; code?: string; retryAfter?: number };

export interface TypingEvent {
  chatId: number;
  user: { Id: number; username: string; displayName?: string | null };
}

export interface ChatCursor {
  lastActivityAt: string;
  id: number;
}

export type Visibility = 'everyone' | 'contacts' | 'nobody';
export type Theme = 'system' | 'light' | 'dark';
export type TextSize = 'small' | 'default' | 'large';

/** Your settings (settings.get / settings.update / settings), the same on every device. */
export interface Settings extends NotificationSettings {
  readReceipts: boolean;
  /** Who sees when you're online and were last. Works both ways: hidden, you don't see theirs. */
  lastSeenVisibility: Visibility;
  photoVisibility: Visibility;
  groupAddPolicy: 'everyone' | 'contacts';
  callPolicy: 'everyone' | 'contacts' | 'nobody';
  /** First messages from strangers wait in Message requests; off, they go straight to your chats. */
  messageRequests: boolean;
  /** Archived chats stay archived when a new message arrives. */
  keepArchived: boolean;
  enterToSend: boolean;
  theme: Theme;
  /** How large messages and the composer's text are. */
  textSize: TextSize;
}

export interface NotificationSettings {
  notifyPreviews: boolean;
  notifySounds: boolean;
  /** In groups: every message, or only replies to you (and @mentions, once they exist). */
  groupNotifyMode: 'all' | 'mentions';
  mentionsBreakMute: boolean;
  /** Do not disturb until this time; null when off. */
  dndUntil: string | null;
  /** Do not disturb every day between these times ("HH:MM"), on quietZone's clock. */
  quietHours: boolean;
  quietStart: string;
  quietEnd: string;
  /** IANA time zone; null until quiet hours are first turned on. */
  quietZone: string | null;
}

/**
 * The server's word that a new message is worth telling you about (architecture.md §8). Null
 * title and body mean previews are off: say "New message".
 */
export interface Notice {
  chatId: number;
  messageId: number;
  title: string | null;
  body: string | null;
  /** An encrypted message, with previews on: only this device can make the preview. */
  encrypted?: true;
  sound: boolean;
}
