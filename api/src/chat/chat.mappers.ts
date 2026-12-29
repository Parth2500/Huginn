import { EntityManager, In } from 'typeorm';
import { toPublicUser } from 'src/user/entities/user.interface';
import { withPhotoPrivacy } from 'src/user/photo-privacy';
import { MessageReaction } from './entities/message-reaction.entity';
import { MessageHidden } from './entities/message-hidden.entity';
import { SavedMessage } from './entities/saved-message.entity';
import { Message } from './entities/message.entity';
import { MessageDto, ReactionDto, SystemEvent } from './chat.types';

/** How much of a quoted message travels with each reply. */
const EXCERPT_LENGTH = 140;

function toMessageDto(message: Message): MessageDto {
  const deleted = !!message.deletedForAllAt;
  return {
    id: message.id,
    chatId: message.chatId,
    clientMessageId: message.clientMessageId,
    sender: message.sender ? toPublicUser(message.sender) : null,
    kind: message.kind,
    text: deleted || message.kind === 'system' ? null : message.body,
    ciphertext: deleted
      ? null
      : (message.ciphertext?.toString('base64') ?? null),
    system: message.kind === 'system' ? parseSystem(message.body) : null,
    replyTo: message.replyTo
      ? {
          id: message.replyTo.id,
          senderId: message.replyTo.senderId,
          // A quote of a deleted message shows that, not the old text.
          excerpt: message.replyTo.deletedForAllAt
            ? null
            : (message.replyTo.body?.slice(0, EXCERPT_LENGTH) ?? null),
        }
      : null,
    createdAt: message.createdAt,
    editedAt: message.editedAt,
    deleted,
    deletedById: deleted ? message.deletedById : null,
    reactions: [],
  };
}

/** Groups a message's reactions (oldest first) by emoji, as `viewerId` may see them. */
export function reactionsOf(
  rows: MessageReaction[],
  viewerId?: number,
): ReactionDto[] {
  const byEmoji = new Map<string, number[]>();
  for (const { emoji, userId, private: unseen } of rows) {
    if (!unseen || userId === viewerId) {
      byEmoji.set(emoji, [...(byEmoji.get(emoji) ?? []), userId]);
    }
  }
  return [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds }));
}

/**
 * Messages as every member of their chat may see them: without photos that are set to Nobody.
 * For one `viewerId`, quotes of messages hidden from them are emptied too, reactions include
 * the ones only that person sees, and `saved` says what they kept.
 */
export async function toMessageDtos(
  manager: EntityManager,
  messages: Message[],
  viewerId?: number,
): Promise<MessageDto[]> {
  const dtos = messages.map(toMessageDto);
  const quotes = dtos.flatMap((m) => (m.replyTo ? [m.replyTo] : []));
  if (viewerId !== undefined && quotes.length > 0) {
    const hidden = await manager.findBy(MessageHidden, {
      userId: viewerId,
      messageId: In(quotes.map((q) => q.id)),
    });
    const ids = new Set(hidden.map((h) => h.messageId));
    for (const quote of quotes.filter((q) => ids.has(q.id))) {
      quote.excerpt = null;
    }
  }
  const senders = await withPhotoPrivacy(
    manager,
    dtos.flatMap((m) => (m.sender ? [m.sender] : [])),
  );
  const byId = new Map(senders.map((s) => [s.Id, s]));
  const reactions = await reactionRows(manager, dtos);
  const saved = await savedIds(manager, dtos, viewerId);
  return dtos.map((m) => ({
    ...m,
    sender: m.sender ? byId.get(m.sender.Id) : null,
    reactions: reactionsOf(reactions.get(m.id) ?? [], viewerId),
    ...(saved ? { saved: saved.has(m.id) } : {}),
  }));
}

/** Which of these the viewer saved; null when there's no one viewer. */
async function savedIds(
  manager: EntityManager,
  messages: MessageDto[],
  viewerId?: number,
) {
  if (viewerId === undefined) {
    return null;
  }
  const rows =
    messages.length === 0
      ? []
      : await manager.find(SavedMessage, {
          where: { userId: viewerId, messageId: In(messages.map((m) => m.id)) },
          select: { id: true, messageId: true },
        });
  return new Set(rows.map((row) => row.messageId));
}

async function reactionRows(manager: EntityManager, messages: MessageDto[]) {
  const byMessage = new Map<number, MessageReaction[]>();
  const ids = messages
    .filter((m) => m.kind !== 'system' && !m.deleted)
    .map((m) => m.id);
  if (ids.length === 0) {
    return byMessage;
  }
  const rows = await manager.find(MessageReaction, {
    where: { messageId: In(ids) },
    order: { createdAt: 'ASC', userId: 'ASC' },
  });
  for (const row of rows) {
    byMessage.set(row.messageId, [
      ...(byMessage.get(row.messageId) ?? []),
      row,
    ]);
  }
  return byMessage;
}

function parseSystem(body: string): SystemEvent | null {
  try {
    return JSON.parse(body) as SystemEvent;
  } catch {
    return null;
  }
}
