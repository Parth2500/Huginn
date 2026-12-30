import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  IsNull,
  LessThan,
  Not,
  Repository,
} from 'typeorm';
import { ChatsService } from 'src/chat/chats.service';
import { ChatMember } from 'src/chat/entities/chat-member.entity';
import { User } from 'src/user/entities/user.entity';
import { CreateReportDto } from './reports.dto';
import {
  Moderator,
  Report,
  ReportedMessage,
  ReportOutcome,
} from './report.entity';

const PAGE = 30;

interface FoundMessage {
  id: number;
  createdAt: Date;
  senderId: number | null;
  username: string | null;
  body: string | null;
  chatId: number;
  chatKind: string;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly chats: ChatsService,
    @InjectRepository(Report) private readonly reports: Repository<Report>,
    @InjectRepository(Moderator)
    private readonly moderators: Repository<Moderator>,
  ) {}

  /** Nobody but the moderators hears of it, least of all the person reported. */
  async create(reporterId: number, input: CreateReportDto): Promise<void> {
    const { personId = null, groupId = null } = input;
    if ((personId === null) === (groupId === null)) {
      throw new BadRequestException('Report one person or one group.');
    }
    if (personId === reporterId) {
      throw new BadRequestException("You can't report yourself.");
    }
    await this.dataSource.transaction((manager) =>
      this.store(manager, reporterId, personId, groupId, input),
    );
  }

  private async store(
    manager: EntityManager,
    reporterId: number,
    personId: number | null,
    groupId: number | null,
    input: CreateReportDto,
  ): Promise<void> {
    if (groupId !== null) {
      await this.chats.lockChats(manager, [groupId]);
    }
    // Someone deleting their account at this moment must not leave a report behind.
    const people = [reporterId, ...(personId === null ? [] : [personId])];
    if (!(await this.chats.holdPeople(manager, people))) {
      throw new NotFoundException('That person could not be found.');
    }
    if (
      groupId !== null &&
      !(await manager.exists(ChatMember, {
        where: {
          chatId: groupId,
          userId: reporterId,
          chat: { kind: 'group' },
        },
      }))
    ) {
      throw new NotFoundException('That group could not be found.');
    }

    const wanted = new Map((input.messages ?? []).map((m) => [m.id, m.text]));
    const found = await this.readable(manager, reporterId, [...wanted.keys()]);
    if (
      found.length !== wanted.size ||
      found.some((m) =>
        personId !== null ? m.senderId !== personId : m.chatId !== groupId,
      )
    ) {
      throw new BadRequestException(
        "Some of those messages can't be reported.",
      );
    }
    const messages = found.map((m): ReportedMessage => {
      const text = m.body ?? wanted.get(m.id)?.trim();
      if (!text) {
        throw new BadRequestException(
          "Some of those messages can't be reported.",
        );
      }
      return {
        id: m.id,
        sentAt: m.createdAt.toISOString(),
        sender: { id: m.senderId, username: m.username },
        text,
        verified: m.body !== null,
      };
    });
    await manager.insert(Report, {
      reporterId,
      personId,
      groupId:
        groupId ?? found.find((m) => m.chatKind === 'group')?.chatId ?? null,
      reason: input.reason,
      note: input.note?.trim() || null,
      messages,
    });
  }

  /** Those of these messages that this person can see in their chats (as MessagesService.page). */
  private async readable(
    manager: EntityManager,
    userId: number,
    ids: number[],
  ): Promise<FoundMessage[]> {
    if (ids.length === 0) {
      return [];
    }
    return manager.query(
      `SELECT m.id, m."createdAt", m."senderId", u.username, m.body, m."chatId", c.kind AS "chatKind"
         FROM message m
         JOIN chat c ON c.id = m."chatId"
         JOIN chat_member cm ON cm."chatId" = m."chatId" AND cm."userId" = $1
         LEFT JOIN "user" u ON u."Id" = m."senderId" AND u."deletedAt" IS NULL
        WHERE m.id = ANY($2) AND m.kind = 'text' AND m."deletedForAllAt" IS NULL
          AND m.id > GREATEST(cm."clearedBeforeMessageId", cm."joinedAfterMessageId")
          AND (cm."leftAfterMessageId" IS NULL OR m.id <= cm."leftAfterMessageId")
          AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h."messageId" = m.id AND h."userId" = $1)
        ORDER BY m.id`,
      [userId, ids],
    );
  }

  /** Whether to show someone the reports at all, and how many wait. */
  async access(userId: number) {
    const moderator = await this.isModerator(userId);
    return {
      moderator,
      open: moderator
        ? await this.reports.count({ where: { closedAt: IsNull() } })
        : 0,
    };
  }

  /** Newest first: the ones that wait, or the ones already closed. */
  async list(userId: number, closed: boolean, before?: number) {
    await this.assertModerator(userId);
    const rows = await this.reports.find({
      where: {
        closedAt: closed ? Not(IsNull()) : IsNull(),
        ...(before ? { id: LessThan(before) } : {}),
      },
      relations: { reporter: true, person: true, group: true, closedBy: true },
      order: { id: 'DESC' },
      take: PAGE + 1,
    });
    return {
      reports: rows.slice(0, PAGE).map(toDto),
      hasMore: rows.length > PAGE,
    };
  }

  /** Two moderators may press at once: the first one's outcome stands. */
  async close(userId: number, id: number, outcome: ReportOutcome) {
    await this.assertModerator(userId);
    const { affected } = await this.reports.update(
      { id, closedAt: IsNull() },
      { closedAt: new Date(), closedById: userId, outcome },
    );
    if (!affected && !(await this.reports.existsBy({ id }))) {
      throw new NotFoundException('That report could not be found.');
    }
  }

  private isModerator(userId: number) {
    return this.moderators.existsBy({ userId });
  }

  private async assertModerator(userId: number) {
    if (!(await this.isModerator(userId))) {
      throw new ForbiddenException('Only moderators can see reports.');
    }
  }
}

const personOf = (user: User | null) =>
  user && {
    Id: user.Id,
    username: user.username,
    displayName: user.displayName,
  };

const toDto = (report: Report) => ({
  id: report.id,
  reason: report.reason,
  note: report.note,
  messages: report.messages,
  createdAt: report.createdAt,
  reporter: personOf(report.reporter),
  person: personOf(report.person),
  group: report.group && { id: report.group.id, title: report.group.title },
  closed: report.closedAt && {
    at: report.closedAt,
    by: personOf(report.closedBy),
    outcome: report.outcome,
  },
});
