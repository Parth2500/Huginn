import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { toMessageDtos } from './chat.mappers';
import { SavedPage } from './chat.types';
import { ChatRuleError, ChatsService } from './chats.service';
import { ChatMember } from './entities/chat-member.entity';
import { MessageHidden } from './entities/message-hidden.entity';
import { Message } from './entities/message.entity';
import { SavedMessage } from './entities/saved-message.entity';
import { Addressed, UpdatesService } from './updates.service';

const SAVED_PAGE = 30;

/** Messages people keep for later (product-spec.md §10). Only your own devices hear about yours. */
@Injectable()
export class SavedMessagesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly chatsService: ChatsService,
    private readonly updatesService: UpdatesService,
  ) {}

  /** Saves or unsaves messages, all or none. Repeating it changes nothing. */
  async set(
    userId: number,
    messageIds: number[],
    saved: boolean,
  ): Promise<{ updates: Addressed[] }> {
    return this.dataSource.transaction(async (manager) => {
      if (saved) {
        await this.checkSavable(manager, userId, messageIds);
      }
      const changed = saved
        ? await manager
            .createQueryBuilder()
            .insert()
            .into(SavedMessage)
            .values(messageIds.map((messageId) => ({ userId, messageId })))
            .orIgnore()
            .returning(['messageId'])
            .execute()
        : await manager
            .createQueryBuilder()
            .delete()
            .from(SavedMessage)
            .where({ userId, messageId: In(messageIds) })
            .returning(['messageId'])
            .execute();
      const ids = (changed.raw as { messageId: number }[]).map(
        (row) => row.messageId,
      );
      if (ids.length === 0) {
        return { updates: [] };
      }
      const messages = await manager.find(Message, {
        where: { id: In(ids) },
        select: { id: true, chatId: true },
      });
      const byChat = new Map<number, number[]>();
      for (const { id, chatId } of messages) {
        byChat.set(chatId, [...(byChat.get(chatId) ?? []), id]);
      }
      return {
        updates: await this.updatesService.append(
          manager,
          [...byChat].map(([chatId, messageIds]) => ({
            userId,
            payload: {
              type: 'message.saved' as const,
              data: { chatId, messageIds, saved },
            },
          })),
        ),
      };
    });
  }

  /** What you saved, newest save first; `before` is the last page's `next`. */
  async list(userId: number, before?: number): Promise<SavedPage> {
    const manager = this.dataSource.manager;
    const query = this.visible(manager, userId)
      .innerJoin(SavedMessage, 's', 's.messageId = m.id AND s.userId = :userId')
      .select('s.id', 'id')
      .addSelect('m.id', 'messageId')
      .addSelect('s.savedAt', 'savedAt')
      .orderBy('s.id', 'DESC')
      .limit(SAVED_PAGE + 1);
    if (before) {
      query.andWhere('s.id < :before', { before });
    }
    const rows: { id: number; messageId: number; savedAt: Date }[] =
      await query.getRawMany();
    const page = rows.slice(0, SAVED_PAGE);
    const messages = await toMessageDtos(
      manager,
      await manager.find(Message, {
        where: { id: In(page.map((row) => row.messageId)) },
        relations: { sender: true, replyTo: true },
      }),
      userId,
    );
    const byId = new Map(messages.map((m) => [m.id, m]));
    return {
      saved: page.flatMap(({ messageId, savedAt }) => {
        const message = byId.get(messageId);
        return message ? [{ savedAt, message }] : [];
      }),
      chats: await this.chatsService.summaries(userId, [
        ...new Set(messages.map((m) => m.chatId)),
      ]),
      next: rows.length > SAVED_PAGE ? page[page.length - 1].id : null,
    };
  }

  private async checkSavable(
    manager: EntityManager,
    userId: number,
    messageIds: number[],
  ) {
    const found = await this.visible(manager, userId)
      .andWhere('m.id IN (:...messageIds)', { messageIds })
      .getCount();
    if (found !== messageIds.length) {
      throw new ChatRuleError(
        messageIds.length === 1
          ? "That message can't be saved."
          : "Some of those messages can't be saved.",
      );
    }
  }

  /** Messages with something in them that this person can still open in their chats. */
  private visible(manager: EntityManager, userId: number) {
    return manager
      .createQueryBuilder(Message, 'm')
      .innerJoin(
        ChatMember,
        'cm',
        'cm.chatId = m.chatId AND cm.userId = :userId',
      )
      .leftJoin(MessageHidden, 'h', 'h.messageId = m.id AND h.userId = :userId')
      .where('h.messageId IS NULL')
      .andWhere(`m.kind = 'text'`)
      .andWhere('m.deletedForAllAt IS NULL')
      .andWhere(
        'm.id > GREATEST(cm.joinedAfterMessageId, cm.clearedBeforeMessageId)',
      )
      .andWhere(
        '(cm.leftAfterMessageId IS NULL OR m.id <= cm.leftAfterMessageId)',
      )
      .setParameters({ userId });
  }
}
