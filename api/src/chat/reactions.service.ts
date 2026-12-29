import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { MlsGroup } from 'src/encryption/mls-group.entity';
import { ChatMember } from './entities/chat-member.entity';
import { Chat } from './entities/chat.entity';
import { MessageHidden } from './entities/message-hidden.entity';
import { MessageReaction } from './entities/message-reaction.entity';
import { Message } from './entities/message.entity';
import { reactionsOf } from './chat.mappers';
import { ChatRuleError, ChatsService } from './chats.service';
import { isEmoji } from './emoji';
import { Addressed, UpdatesService } from './updates.service';

/** Reactions to messages (product-spec.md §10): one per person per message. */
@Injectable()
export class ReactionsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly chatsService: ChatsService,
    private readonly updatesService: UpdatesService,
  ) {}

  /** Sets your reaction to a message, or takes it away with `null`. Repeating it changes nothing. */
  async react(
    userId: number,
    messageId: number,
    choice: unknown,
  ): Promise<{ updates: Addressed[] }> {
    if (choice !== null && !isEmoji(choice)) {
      throw new ChatRuleError('React with one emoji.');
    }
    const emoji = choice as string | null;
    const notFound = new ChatRuleError("That message couldn't be found.");
    if (!Number.isInteger(messageId)) {
      throw notFound;
    }
    return this.dataSource.transaction(async (manager) => {
      const where = { id: messageId };
      const found = await manager.findOne(Message, {
        where,
        select: { id: true, chatId: true },
      });
      if (!found) {
        throw notFound;
      }
      const { chatId } = found;
      // Two reactions at once must not each tell people about only their own.
      await this.chatsService.lockChats(manager, [chatId]);
      const message = await manager.findOneByOrFail(Message, where);
      const chat = await manager.findOneByOrFail(Chat, { id: chatId });
      const members = await manager.findBy(ChatMember, { chatId });
      const hidden = await manager.existsBy(MessageHidden, {
        messageId,
        userId,
      });
      const sees = (m: ChatMember) =>
        messageId > m.joinedAfterMessageId &&
        messageId > m.clearedBeforeMessageId;
      const me = members.find((m) => m.userId === userId);
      if (me?.status !== 'active' || !sees(me) || hidden) {
        throw notFound;
      }
      if (message.kind !== 'text' || message.deletedForAllAt) {
        throw new ChatRuleError("You can't react to that message.");
      }
      // The server would read the emoji (architecture.md §7.4).
      if (await manager.existsBy(MlsGroup, { chatId })) {
        throw new ChatRuleError(
          "Reactions aren't available in encrypted chats yet.",
        );
      }

      let unseen = false;
      if (chat.kind === 'direct') {
        const blocks = await this.chatsService.blocksAmong(
          members.map((m) => m.userId),
          manager,
        );
        if (blocks.some((b) => b.blockerId === userId)) {
          throw new ChatRuleError(
            'You blocked this person. Unblock them to react.',
          );
        }
        unseen = blocks.length > 0;
      }

      const mine = await manager.findOneBy(MessageReaction, {
        messageId,
        userId,
      });
      if ((mine?.emoji ?? null) === emoji) {
        return { updates: [] };
      }
      if (emoji === null) {
        await manager.delete(MessageReaction, { messageId, userId });
      } else {
        await manager.upsert(
          MessageReaction,
          { messageId, userId, emoji, private: unseen, createdAt: new Date() },
          ['messageId', 'userId'],
        );
      }

      const rows = await manager.find(MessageReaction, {
        where: { messageId },
        order: { createdAt: 'ASC', userId: 'ASC' },
      });
      // Someone who blocked you hears nothing, unless you take back a reaction they had seen.
      const quiet = unseen && (mine === null || mine.private);
      const audience = quiet
        ? [me]
        : members.filter(
            (m) => (m.status === 'active' || m.status === 'request') && sees(m),
          );
      return {
        updates: await this.updatesService.append(
          manager,
          audience.map((m) => ({
            userId: m.userId,
            payload: {
              type: 'message.reactions' as const,
              data: {
                chatId,
                messageId,
                reactions: reactionsOf(rows, m.userId),
              },
            },
          })),
        ),
      };
    });
  }
}
