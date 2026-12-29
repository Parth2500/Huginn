import { EntityManager, In } from 'typeorm';
import { toPublicUser } from 'src/user/entities/user.interface';
import { withPhotoPrivacy } from 'src/user/photo-privacy';
import { MessageHidden } from './entities/message-hidden.entity';
import { Message } from './entities/message.entity';
import { MessageDto, SystemEvent } from './chat.types';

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
  };
}

/**
 * Messages as every member of their chat may see them: without photos that are set to Nobody.
 * For one `viewerId`, quotes of messages hidden from them are emptied too.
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
  return dtos.map((m) =>
    m.sender ? { ...m, sender: byId.get(m.sender.Id) } : m,
  );
}

function parseSystem(body: string): SystemEvent | null {
  try {
    return JSON.parse(body) as SystemEvent;
  } catch {
    return null;
  }
}
