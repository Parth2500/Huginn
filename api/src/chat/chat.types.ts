import { IPublicUser } from 'src/user/entities/user.interface';
import { ChatKind, GroupPolicy } from './entities/chat.entity';
import { MemberRole, MemberStatus } from './entities/chat-member.entity';
import { MessageKind } from './entities/message.entity';

/** What clients receive. Mirrored in web/src/app/models. Version 1 of the realtime protocol. */
export const PROTOCOL_VERSION = 1;

/**
 * What a system message records (product-spec.md §3.10). Clients word it, so "You" and names
 * fit the reader.
 */
export type SystemEvent = {
  actorId: number;
  /** Display names at the time, for people who have since left. */
  names?: Record<number, string>;
} & (
  | { type: 'group.created'; title: string }
  | { type: 'group.renamed'; title: string }
  | { type: 'group.description' }
  | { type: 'group.photo' }
  | {
      type: 'group.setting';
      setting: 'editInfo' | 'addMember' | 'send';
      value: GroupPolicy;
    }
  | { type: 'group.added'; userIds: number[] }
  /** Came in through an invite link. */
  | { type: 'group.joined' }
  | { type: 'group.removed'; userId: number }
  | { type: 'group.role'; userId: number; role: MemberRole }
  | { type: 'group.left' }
  /** A call has finished; `seconds` is talk time (0 unless it was answered). */
  | {
      type: 'call.ended';
      callId: number;
      callerId: number;
      reason: 'completed' | 'declined' | 'missed' | 'failed';
      seconds: number;
    }
);

/** One emoji on a message and who chose it, in the order they did. */
export interface ReactionDto {
  emoji: string;
  userIds: number[];
}

export interface MessageDto {
  id: number;
  chatId: number;
  clientMessageId: string | null;
  sender: IPublicUser | null;
  kind: MessageKind;
  /** Null once deleted for everyone, for system messages, and in encrypted chats. */
  text: string | null;
  /** Encrypted chats: the MLS message in base64, for the devices to decrypt. */
  ciphertext: string | null;
  /** Set on system messages only. */
  system: SystemEvent | null;
  replyTo: {
    id: number;
    senderId: number | null;
    excerpt: string | null;
  } | null;
  createdAt: Date;
  editedAt: Date | null;
  deleted: boolean;
  /** Who deleted it for everyone: the sender, or a group admin. */
  deletedById: number | null;
  /** The emoji first used comes first. Empty once deleted for everyone. */
  reactions: ReactionDto[];
  /** Whether you saved it. Left out where one copy of the message goes to several people. */
  saved?: boolean;
}

/** A page of your saved messages, newest save first, with the chats they're in. */
export interface SavedPage {
  saved: { savedAt: Date; message: MessageDto }[];
  chats: ChatSummary[];
  /** Where the next page starts; null on the last. */
  next: number | null;
}

export interface MemberDto extends IPublicUser {
  role: MemberRole;
}

/** Your own state in a chat. Nobody else sees it. */
export interface MyChatState {
  role: MemberRole;
  status: MemberStatus;
  pinnedAt: Date | null;
  pinOrder: number | null;
  archivedAt: Date | null;
  mutedUntil: Date | null;
  markedUnread: boolean;
  lastDeliveredMessageId: number;
  lastReadMessageId: number;
  clearedBeforeMessageId: number;
  /** Deleted from your list at this time; a newer message brings the chat back. */
  hiddenAt: Date | null;
  /** Direct chats: you blocked the other person. */
  blocked: boolean;
  /** Direct chats: the other person hasn't accepted your message request yet. */
  awaitingAcceptance: boolean;
}

export interface ChatSummary {
  id: number;
  kind: ChatKind;
  title: string | null;
  description: string | null;
  avatarUrl: string | null;
  createdAt: Date;
  lastActivityAt: Date;
  members: MemberDto[];
  lastMessage: MessageDto | null;
  unreadCount: number;
  me: MyChatState;
  /** Set when the chat is encrypted: its MLS group and that group's current epoch. */
  mls: { groupId: string; epoch: number } | null;
  /** How far every other member has received and read: your ticks (architecture.md §6). */
  receipts: Receipts;
  policies: {
    editInfo: GroupPolicy;
    addMember: GroupPolicy;
    send: GroupPolicy;
  };
  /** People waiting to join by invite link; 0 for anyone who can't let them in. */
  joinRequests: number;
}

/** How long an invite link works; null is until it's revoked. */
export type InviteExpiry = '1d' | '7d' | '30d';

/** A group's invite link, for its admins. The link is `/join/<code>` on the web app. */
export interface GroupInviteDto {
  id: number;
  code: string;
  createdAt: Date;
  expiresAt: Date | null;
  needsApproval: boolean;
  joins: number;
}

export interface JoinRequestDto {
  user: IPublicUser;
  createdAt: Date;
}

/** What someone with an invite link sees before joining, and where they stand. */
export interface InvitePreview {
  chatId: number;
  title: string;
  avatarUrl: string | null;
  memberCount: number;
  /** An admin has to let this person in. */
  needsApproval: boolean;
  state: 'open' | 'waiting' | 'declined' | 'member' | 'full';
}

/**
 * Your messages up to `deliveredUpTo` reached every other member (✓✓), and up to `readUpTo`
 * every other member read them (✓✓ in the read colour). In a direct chat, read stays 0 unless
 * both of you have read receipts on.
 */
export interface Receipts {
  deliveredUpTo: number;
  readUpTo: number;
}

/** One member's line in message info: when your message reached them, and when they read it. */
export interface MessageInfoEntry {
  user: IPublicUser;
  /** Reached at least one of their devices; the time is null for history from before 1.4. */
  delivered: boolean;
  deliveredAt: Date | null;
  /** False when they read it but their reads aren't shared (receipts off). */
  read: boolean;
  readAt: Date | null;
}

/** How long a mute lasts; `null` unmutes. */
export type MuteFor = '8h' | '1w' | 'always' | null;

/**
 * One change to your own state in one or more chats (`chat.state`). Exactly one field is set.
 * `unread: false` marks the chats read up to their last message. `clear` hides every message so
 * far, for you only; `delete` also takes a direct chat out of your list until a new message.
 */
export type ChatStateChange =
  | { pin: boolean }
  | { archive: boolean }
  | { mute: MuteFor }
  | { unread: boolean }
  | { clear: true }
  | { delete: true }
  /** Accepts a message request: the chat moves to your main list. */
  | { accept: true };

/** The list's folders. The main list leaves archived chats out. */
export type ChatFolder = 'main' | 'archived' | 'requests';

/** Durable changes, delivered live and replayed by `sync`. */
export type UpdatePayload =
  | { type: 'chat.new'; data: { chat: ChatSummary } }
  /** A group deleted for everyone. */
  | { type: 'chat.removed'; data: { chatId: number } }
  | { type: 'message.new'; data: { message: MessageDto } }
  | {
      type: 'chat.state';
      data: { chatId: number; me: MyChatState; unreadCount: number };
    }
  /** Someone's watermark moved, and with it the ticks on your messages. */
  | { type: 'receipt'; data: { chatId: number } & Receipts }
  /** Edited: the message comes again with its new text and `editedAt`. */
  | { type: 'message.edited'; data: { message: MessageDto } }
  /** Deleted for everyone: the message comes again as a tombstone (no text). */
  | { type: 'message.deleted'; data: { message: MessageDto } }
  /** All of a message's reactions, after one was added, changed or taken away. */
  | {
      type: 'message.reactions';
      data: { chatId: number; messageId: number; reactions: ReactionDto[] };
    }
  /** You saved these or took them back: only your own devices hear it. */
  | {
      type: 'message.saved';
      data: { chatId: number; messageIds: number[]; saved: boolean };
    }
  /** Deleted for me: only your own devices hear it. */
  | { type: 'message.hidden'; data: { chatId: number; messageIds: number[] } }
  /** These devices of yours were added to an encrypted chat: get the welcome (`mls.welcomes`). */
  | { type: 'mls.welcome'; data: { chatId: number; deviceIds: number[] } }
  /** An encrypted chat moved on from `epoch`. The device that made the commit hears it too. */
  | {
      type: 'mls.commit';
      data: {
        chatId: number;
        epoch: number;
        deviceId: number;
        requestId: string;
        commit: string;
      };
    };

export type UpdateDto = UpdatePayload & { seq: number };

/** `retryAfter` (seconds) comes with a refusal for going too fast: the same request may work then. */
export type Ack<T> =
  | ({ ok: true } & T)
  | { ok: false; error: string; code?: string; retryAfter?: number };

/** Who may see a person's last seen and photo, and who may add them to groups. */
export interface Privacy {
  lastSeenVisibility: 'everyone' | 'contacts' | 'nobody';
  photoVisibility: 'everyone' | 'contacts' | 'nobody';
  groupAddPolicy: 'everyone' | 'contacts';
  /** Who may ring you. Calls need a direct chat, so Everyone and Contacts behave alike for now. */
  callPolicy: 'everyone' | 'contacts' | 'nobody';
}

export const DEFAULT_PRIVACY: Privacy = {
  lastSeenVisibility: 'contacts',
  photoVisibility: 'everyone',
  groupAddPolicy: 'contacts',
  callPolicy: 'contacts',
};
