import { EntityManager } from 'typeorm';
import { toPublicUser } from 'src/user/entities/user.interface';
import { withPhotoPrivacy } from 'src/user/photo-privacy';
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

/** Messages as every member of their chat may see them: without photos that are set to Nobody. */
export async function toMessageDtos(
  manager: EntityManager,
  messages: Message[],
): Promise<MessageDto[]> {
  const dtos = messages.map(toMessageDto);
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
