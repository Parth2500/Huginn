import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Subject } from 'rxjs';
import { DataSource, EntityManager, In, IsNull, Not } from 'typeorm';
import { IPublicUser, toPublicUser } from 'src/user/entities/user.interface';
import { User } from 'src/user/entities/user.entity';
import { withPhotoPrivacy } from 'src/user/photo-privacy';
import { toMessageDtos } from './chat.mappers';
import { SystemEvent, UpdatePayload } from './chat.types';
import { ChatRuleError, ChatsService } from './chats.service';
import { Call, CallReason, CallState } from './entities/call.entity';
import { ChatMember } from './entities/chat-member.entity';
import { Chat } from './entities/chat.entity';
import { Message } from './entities/message.entity';
import { Addressed, UpdatesService } from './updates.service';

export interface CallDto {
  id: number;
  chatId: number;
  callerId: number;
  calleeId: number;
  state: CallState;
  reason: CallReason | null;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
}

/** One line of someone's call history, from their side. */
export interface PastCallDto {
  id: number;
  chatId: number;
  person: IPublicUser;
  way: 'out' | 'in' | 'missed';
  at: string;
  seconds: number;
}

/** What the gateway publishes when a call moves on: the call, and the history line if it ended. */
export interface CallChange {
  call: CallDto;
  updates: Addressed[];
}

type Step = { state: 'active' } | { reason: CallReason } | null;

const REFUSED = "Can't call this person.";
const RING_MS = 45_000;

const toCallDto = (call: Call): CallDto => ({
  id: call.id,
  chatId: call.chatId,
  callerId: call.callerId,
  calleeId: call.calleeId,
  state: call.state,
  reason: call.reason,
  startedAt: call.startedAt.toISOString(),
  answeredAt: call.answeredAt?.toISOString() ?? null,
  endedAt: call.endedAt?.toISOString() ?? null,
});

/**
 * One-to-one audio calls: who may ring whom, the one-call-at-a-time rule, the ring timeout, and
 * the history line in the chat. Voice never touches the server; this only keeps the state.
 */
@Injectable()
export class CallsService implements OnModuleInit, OnModuleDestroy {
  /** Every move of every call, for the gateway to deliver. */
  readonly changes = new Subject<CallChange>();
  private readonly timers = new Map<number, NodeJS.Timeout>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly chats: ChatsService,
    private readonly updates: UpdatesService,
  ) {}

  /** A restart drops every live call, so none may stay open and keep people "busy". */
  async onModuleInit() {
    // shortcut: no history line for calls cut off by a restart, add one if it ever matters.
    await this.dataSource.query(
      `UPDATE call SET state = 'ended', reason = 'failed', "endedAt" = now() WHERE state <> 'ended'`,
    );
  }

  onModuleDestroy() {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
  }

  async get(callId: number): Promise<CallDto | null> {
    const call = await this.dataSource.manager.findOneBy(Call, { id: callId });
    return call ? toCallDto(call) : null;
  }

  /** The newest calls someone made and got, without those in history they cleared or deleted. */
  async history(userId: number): Promise<PastCallDto[]> {
    // shortcut: the newest 100, add paging when someone needs older ones.
    // The second: a call's line in the chat is stamped just before the call's own end.
    const ids: { id: number }[] = await this.dataSource.query(
      `SELECT c.id FROM call c
         JOIN chat_member m ON m."chatId" = c."chatId" AND m."userId" = $1
         LEFT JOIN message cleared ON cleared.id = m."clearedBeforeMessageId"
        WHERE (c."callerId" = $1 OR c."calleeId" = $1) AND c.state = 'ended'
          AND c."endedAt" > COALESCE(cleared."createdAt" + interval '1 second', '-infinity')
        ORDER BY c.id DESC LIMIT 100`,
      [userId],
    );
    const { manager } = this.dataSource;
    const calls = await manager.find(Call, {
      where: { id: In(ids.map((row) => row.id)) },
      order: { id: 'DESC' },
    });
    const other = (call: Call) =>
      call.callerId === userId ? call.calleeId : call.callerId;
    const users = await withPhotoPrivacy(
      this.dataSource,
      await manager.findBy(User, { Id: In(calls.map(other)) }),
      userId,
    );
    return calls.flatMap((call) => {
      const person = users.find((u) => u.Id === other(call));
      if (!person) {
        return [];
      }
      const way =
        call.callerId === userId
          ? ('out' as const)
          : call.reason === 'missed'
            ? ('missed' as const)
            : ('in' as const);
      return {
        id: call.id,
        chatId: call.chatId,
        person: toPublicUser(person),
        way,
        at: call.startedAt.toISOString(),
        seconds: call.answeredAt
          ? Math.floor((+call.endedAt - +call.answeredAt) / 1000)
          : 0,
      };
    });
  }

  /** Rings someone. Every refusal reads the same, so the caller can't tell which rule applied. */
  async start(callerId: number, calleeId: number): Promise<CallDto> {
    const call = await this.dataSource.transaction(async (manager) => {
      // One lock for all call starts: two people ringing each other at once must not both win.
      await manager.query('SELECT pg_advisory_xact_lock(7001)');
      const chat = await this.mayRing(manager, callerId, calleeId);
      const both = In([callerId, calleeId]);
      if (
        await manager.exists(Call, {
          where: [
            { callerId: both, state: Not('ended') },
            { calleeId: both, state: Not('ended') },
          ],
        })
      ) {
        throw new ChatRuleError('Busy.');
      }
      return manager.save(
        manager.create(Call, { chatId: chat.id, callerId, calleeId }),
      );
    });
    const dto = toCallDto(call);
    this.timers.set(
      call.id,
      setTimeout(
        () => void this.expire(call.id).catch(() => undefined),
        Number(process.env.CALL_RING_MS ?? RING_MS),
      ).unref(),
    );
    this.changes.next({ call: dto, updates: [] });
    return dto;
  }

  accept(userId: number, callId: number) {
    return this.transition(callId, userId, (call) =>
      call.state === 'ringing' && call.calleeId === userId
        ? { state: 'active' }
        : null,
    );
  }

  decline(userId: number, callId: number) {
    return this.transition(callId, userId, (call) =>
      call.state === 'ringing' && call.calleeId === userId
        ? { reason: 'declined' }
        : null,
    );
  }

  /** Hang up, or cancel while it still rings (that is a missed call for the other side). */
  end(userId: number, callId: number) {
    return this.transition(callId, userId, (call) => {
      if (call.state === 'active') {
        return { reason: 'completed' };
      }
      return { reason: call.callerId === userId ? 'missed' : 'declined' };
    });
  }

  /** The ring timed out (missed), or both phones went quiet during the call (failed). */
  expire(callId: number) {
    return this.transition(callId, null, (call) => ({
      reason: call.state === 'active' ? 'failed' : 'missed',
    }));
  }

  /** The call someone is in right now, if any. */
  async activeFor(userId: number): Promise<CallDto | null> {
    const call = await this.dataSource.manager.findOne(Call, {
      where: [
        { callerId: userId, state: Not('ended') },
        { calleeId: userId, state: Not('ended') },
      ],
    });
    return call ? toCallDto(call) : null;
  }

  /** The direct chat the two share, if the rules let the first ring the second. */
  private async mayRing(
    manager: EntityManager,
    callerId: number,
    calleeId: number,
  ): Promise<Chat> {
    const refused = new ChatRuleError(REFUSED);
    const chat =
      callerId === calleeId
        ? null
        : await this.chats.findDirect(callerId, calleeId, manager);
    if (!chat) {
      throw refused;
    }
    const members = await manager.findBy(ChatMember, {
      chatId: chat.id,
      userId: In([callerId, calleeId]),
    });
    if (members.length !== 2 || members.some((m) => m.status !== 'active')) {
      throw refused;
    }
    if (
      (await this.chats.hasBlocked(calleeId, callerId, manager)) ||
      (await this.chats.hasBlocked(callerId, calleeId, manager))
    ) {
      throw refused;
    }
    const privacy = await this.chats.privacyOf([calleeId], manager);
    if (privacy.get(calleeId)?.callPolicy === 'nobody') {
      throw refused;
    }
    return chat;
  }

  /** Moves a call one step under a row lock, so two devices answering at once can't both win. */
  private async transition(
    callId: number,
    userId: number | null,
    step: (call: Call) => Step,
  ): Promise<{ call: CallDto; changed: boolean }> {
    const result = await this.dataSource.transaction(async (manager) => {
      const row = await manager.findOne(Call, {
        where: { id: callId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !row ||
        (userId !== null && userId !== row.callerId && userId !== row.calleeId)
      ) {
        throw new ChatRuleError('No such call.');
      }
      const next = row.state === 'ended' ? null : step(row);
      if (!next) {
        return { row, updates: [] as Addressed[], changed: false };
      }
      if ('state' in next) {
        row.state = 'active';
        row.answeredAt = new Date();
        await manager.save(row);
        return { row, updates: [] as Addressed[], changed: true };
      }
      row.state = 'ended';
      row.reason = next.reason;
      row.endedAt = new Date();
      await manager.save(row);
      return {
        row,
        updates: await this.writeLine(manager, row),
        changed: true,
      };
    });
    const call = toCallDto(result.row);
    if (result.changed) {
      clearTimeout(this.timers.get(callId));
      this.timers.delete(callId);
      this.changes.next({ call, updates: result.updates });
    }
    return { call, changed: result.changed };
  }

  /** "Call · 4:05", "Missed call" or "Declined call" in the chat, delivered like any message. */
  private async writeLine(
    manager: EntityManager,
    call: Call,
  ): Promise<Addressed[]> {
    const seconds = call.answeredAt
      ? Math.floor((call.endedAt.getTime() - call.answeredAt.getTime()) / 1000)
      : 0;
    const event: SystemEvent = {
      type: 'call.ended',
      actorId: call.callerId,
      callId: call.id,
      callerId: call.callerId,
      reason: call.reason as 'completed' | 'declined' | 'missed' | 'failed',
      seconds,
    };
    await this.chats.lockChats(manager, [call.chatId]);
    const line = await manager.save(
      manager.create(Message, {
        chatId: call.chatId,
        senderId: null,
        kind: 'system',
        body: JSON.stringify(event),
      }),
    );
    await manager.update(
      Chat,
      { id: call.chatId },
      { lastMessageId: line.id, lastActivityAt: line.createdAt },
    );
    await manager.update(
      ChatMember,
      { chatId: call.chatId, activityAt: Not(IsNull()) },
      { activityAt: null },
    );
    const both = [call.callerId, call.calleeId];
    const [message] = await toMessageDtos(manager, [line]);
    const entries: { userId: number; payload: UpdatePayload }[] = [
      ...both.map((userId) => ({
        userId,
        payload: { type: 'message.new' as const, data: { message } },
      })),
      ...(await this.chats.announceNew(manager, call.chatId, both)),
    ];
    return this.updates.append(manager, entries);
  }
}
