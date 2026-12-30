import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { Subject } from 'rxjs';
import { User } from 'src/user/entities/user.entity';
import { EncryptionService } from 'src/encryption/encryption.service';
import { MlsGroup } from 'src/encryption/mls-group.entity';
import { ChatMember, MemberRole } from './entities/chat-member.entity';
import { Chat } from './entities/chat.entity';
import { GroupJoinRequest } from './entities/group-join-request.entity';
import { Message } from './entities/message.entity';
import { ChatRuleError, ChatsService } from './chats.service';
import { toMessageDtos } from './chat.mappers';
import { SystemEvent, UpdatePayload } from './chat.types';
import { can, GroupAction } from './group-policy';
import { Addressed, UpdatesService } from './updates.service';

const MAX_NAME = 60;
const MAX_DESCRIPTION = 500;
const MAX_ADD = 100;
/** product-spec.md §4.10. */
export const MAX_MEMBERS = 256;

export interface GroupChange {
  chatId: number;
  updates: Addressed[];
  /** People who joined: they and the group now see each other's presence. */
  joined: number[];
  /** People who are out: their open sockets must stop hearing typing. */
  gone: number[];
  memberIds: number[];
}

interface Context {
  manager: EntityManager;
  chat: Chat;
  me: ChatMember;
  /** Active members before the change. */
  members: ChatMember[];
}

interface Outcome {
  events?: SystemEvent[];
  joined?: number[];
  gone?: number[];
}

const denied = () => new ChatRuleError("You're not allowed to do that here.");

/**
 * Running a group (product-spec.md §4). Every change is one transaction: check the rule, change
 * the rows, post the system lines, and give each person their new view of the chat.
 */
@Injectable()
export class GroupsService {
  /** Changes made outside the socket (the photo upload), for the gateway to publish. */
  readonly changed = new Subject<GroupChange>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly chats: ChatsService,
    private readonly updates: UpdatesService,
    private readonly encryption: EncryptionService,
  ) {}

  update(
    userId: number,
    chatId: number,
    input: { title?: unknown; description?: unknown },
  ) {
    return this.run(userId, chatId, async (ctx) => {
      this.require(ctx, 'editInfo');
      const events: SystemEvent[] = [];
      if (input.title !== undefined) {
        const title = typeof input.title === 'string' ? input.title.trim() : '';
        if (!title || title.length > MAX_NAME) {
          throw new ChatRuleError(
            'A group needs a name of up to 60 characters.',
          );
        }
        if (title !== ctx.chat.title) {
          await ctx.manager.update(Chat, { id: chatId }, { title });
          events.push({ type: 'group.renamed', actorId: userId, title });
        }
      }
      if (input.description !== undefined) {
        const text =
          typeof input.description === 'string' ? input.description.trim() : '';
        if (text.length > MAX_DESCRIPTION) {
          throw new ChatRuleError('Keep the description to 500 characters.');
        }
        const description = text || null;
        if (description !== ctx.chat.description) {
          await ctx.manager.update(Chat, { id: chatId }, { description });
          events.push({ type: 'group.description', actorId: userId });
        }
      }
      return { events };
    });
  }

  /** Sets or removes the group photo. `replaced` receives the old file to delete. */
  setPhoto(
    userId: number,
    chatId: number,
    avatarUrl: string | null,
    replaced: (old: string | null) => void,
  ) {
    return this.run(userId, chatId, async (ctx) => {
      this.require(ctx, 'editInfo');
      await ctx.manager.update(Chat, { id: chatId }, { avatarUrl });
      replaced(ctx.chat.avatarUrl);
      return { events: [{ type: 'group.photo', actorId: userId }] };
    });
  }

  settings(userId: number, chatId: number, input: Record<string, unknown>) {
    const columns = {
      editInfo: 'editInfoPolicy',
      addMember: 'addMemberPolicy',
      send: 'sendPolicy',
    } as const;
    return this.run(userId, chatId, async (ctx) => {
      this.require(ctx, 'settings');
      const events: SystemEvent[] = [];
      for (const [setting, column] of Object.entries(columns)) {
        const value = input[setting];
        if (value === undefined || value === ctx.chat[column]) {
          continue;
        }
        if (value !== 'all' && value !== 'admins') {
          throw new ChatRuleError('Choose everyone or only admins.');
        }
        await ctx.manager.update(Chat, { id: chatId }, { [column]: value });
        events.push({
          type: 'group.setting',
          actorId: userId,
          setting: setting as keyof typeof columns,
          value: value,
        });
      }
      return { events };
    });
  }

  add(userId: number, chatId: number, userIds: number[]) {
    return this.run(userId, chatId, async (ctx) => {
      this.require(ctx, 'addMember');
      const current = new Set(ctx.members.map((m) => m.userId));
      const ids = [...new Set(userIds)].filter(
        (id) => Number.isInteger(id) && !current.has(id),
      );
      if (ids.length === 0 || ids.length > MAX_ADD) {
        throw new ChatRuleError('Choose people who are not in the group yet.');
      }
      if (!(await this.chats.holdPeople(ctx.manager, ids))) {
        throw new ChatRuleError("Some of those people couldn't be found.");
      }
      if (!(await this.chats.mayAdd(userId, ids, ctx.manager))) {
        throw new ChatRuleError("Some of those people can't be added.");
      }
      await this.admit(ctx.manager, ctx.chat, ctx.members, ids);
      return {
        events: [{ type: 'group.added', actorId: userId, userIds: ids }],
        joined: ids,
      };
    });
  }

  remove(userId: number, chatId: number, targetId: number) {
    return this.run(userId, chatId, async (ctx) => {
      const target = this.other(ctx, targetId);
      this.require(ctx, 'removeMember', target.role);
      await this.out(ctx.manager, chatId, targetId, 'removed');
      return {
        events: [{ type: 'group.removed', actorId: userId, userId: targetId }],
        gone: [targetId],
      };
    });
  }

  setRole(userId: number, chatId: number, targetId: number, role: unknown) {
    return this.run(userId, chatId, async (ctx) => {
      this.require(ctx, 'setRole');
      const target = this.other(ctx, targetId);
      if (role !== 'admin' && role !== 'member') {
        throw new ChatRuleError('Choose admin or member.');
      }
      if (role === target.role) {
        return {};
      }
      await ctx.manager.update(
        ChatMember,
        { chatId, userId: targetId },
        { role },
      );
      return {
        events: [
          { type: 'group.role', actorId: userId, userId: targetId, role },
        ],
      };
    });
  }

  /** Leaving. An owner with other members names who takes over. */
  leave(userId: number, chatId: number, newOwnerId?: number) {
    return this.run(userId, chatId, async (ctx) => {
      const events: SystemEvent[] = [];
      const others = ctx.members.filter((m) => m.userId !== userId);
      if (ctx.me.role === 'owner' && others.length > 0) {
        const heir = others.find((m) => m.userId === newOwnerId);
        if (!heir) {
          throw new ChatRuleError('Choose who takes over before you leave.');
        }
        await ctx.manager.update(
          ChatMember,
          { chatId, userId: heir.userId },
          { role: 'owner' },
        );
        events.push({
          type: 'group.role',
          actorId: userId,
          userId: heir.userId,
          role: 'owner',
        });
      }
      events.push({ type: 'group.left', actorId: userId });
      await this.out(ctx.manager, chatId, userId, 'left');
      if (others.length === 0) {
        await ctx.manager.update(
          Chat,
          { id: chatId },
          { deletedAt: new Date() },
        );
      }
      return { events, gone: [userId] };
    });
  }

  /** The owner deletes the group for everyone, people who already left included. */
  async delete(userId: number, chatId: number): Promise<GroupChange> {
    return this.dataSource.transaction(async (manager) => {
      const ctx = await this.context(manager, userId, chatId);
      this.require(ctx, 'delete');
      await manager.update(Chat, { id: chatId }, { deletedAt: new Date() });
      const everyone = await manager.find(ChatMember, { where: { chatId } });
      const updates = await this.updates.append(
        manager,
        everyone.map((m) => ({
          userId: m.userId,
          payload: { type: 'chat.removed' as const, data: { chatId } },
        })),
      );
      const ids = ctx.members.map((m) => m.userId);
      return { chatId, updates, joined: [], gone: ids, memberIds: ids };
    });
  }

  // ---- Shared with InvitesService ----

  /** Puts people in the group as members, whoever let them in: an admin or an invite link. */
  async admit(
    manager: EntityManager,
    chat: Chat,
    members: ChatMember[],
    ids: number[],
  ) {
    if (members.length + ids.length > MAX_MEMBERS) {
      throw new ChatRuleError(`A group can have up to ${MAX_MEMBERS} members.`);
    }
    await this.requireKeys(manager, chat.id, ids);
    // New (and returning) members see history from here on.
    const from = chat.lastMessageId ?? 0;
    for (const id of ids) {
      const fresh = {
        status: 'active' as const,
        role: 'member' as const,
        joinedAt: new Date(),
        joinedAfterMessageId: from,
        lastReadMessageId: from,
        lastDeliveredMessageId: from,
        leftAt: null,
        leftAfterMessageId: null,
        hiddenAt: null,
        archivedAt: null,
        pinnedAt: null,
        pinOrder: null,
        markedUnread: false,
      };
      const where = { chatId: chat.id, userId: id };
      if (await manager.exists(ChatMember, { where })) {
        await manager.update(ChatMember, where, fresh);
      } else {
        await manager.insert(ChatMember, { ...where, ...fresh });
      }
    }
    // Whatever they had asked for is settled.
    await manager.delete(GroupJoinRequest, {
      chatId: chat.id,
      userId: In(ids),
    });
  }

  /** The group and its members, locked, if `userId` may do `action` in it. */
  async contextFor(
    manager: EntityManager,
    userId: number,
    chatId: number,
    action: GroupAction,
  ): Promise<Context> {
    const ctx = await this.context(manager, userId, chatId);
    this.require(ctx, action);
    return ctx;
  }

  /** Posts the system lines and gives each person their new view of the group. */
  async record(
    manager: EntityManager,
    chatId: number,
    { events = [], joined = [], gone = [] }: Outcome,
  ): Promise<GroupChange> {
    if (joined.length || gone.length) {
      await this.keysFollow(manager, chatId, gone);
    }
    const memberIds = await this.chats.activeMemberIds(chatId, manager);
    if (events.length === 0) {
      return { chatId, updates: [], joined, gone, memberIds };
    }
    // Someone who is out gets these lines and nothing after them.
    const audience = [...new Set([...memberIds, ...gone])];
    const names = await this.names(manager, events);
    const lines: Message[] = [];
    for (const event of events) {
      lines.push(
        await manager.save(
          manager.create(Message, {
            chatId,
            senderId: null,
            kind: 'system',
            body: JSON.stringify({ ...event, names }),
          }),
        ),
      );
    }
    const last = lines.at(-1);
    await manager.update(
      Chat,
      { id: chatId },
      { lastMessageId: last.id, lastActivityAt: last.createdAt },
    );
    if (gone.length) {
      await manager.update(
        ChatMember,
        { chatId, userId: In(gone) },
        { leftAfterMessageId: last.id },
      );
    }
    const entries: { userId: number; payload: UpdatePayload }[] = [];
    for (const message of await toMessageDtos(manager, lines)) {
      for (const id of audience) {
        entries.push({
          userId: id,
          payload: { type: 'message.new', data: { message } },
        });
      }
    }
    entries.push(...(await this.chats.announceNew(manager, chatId, audience)));
    return {
      chatId,
      updates: await this.updates.append(manager, entries),
      joined,
      gone,
      memberIds,
    };
  }

  // ----

  private async run(
    userId: number,
    chatId: number,
    change: (ctx: Context) => Promise<Outcome>,
  ): Promise<GroupChange> {
    return this.dataSource.transaction(async (manager) => {
      const ctx = await this.context(manager, userId, chatId);
      return this.record(manager, chatId, await change(ctx));
    });
  }

  /** An encrypted group takes only people who can read it. */
  async requireKeys(manager: EntityManager, chatId: number, ids: number[]) {
    if (!(await manager.existsBy(MlsGroup, { chatId }))) {
      return;
    }
    const devices = await this.encryption.devicesOf(ids, manager);
    if (!ids.every((id) => devices.some((d) => d.userId === id))) {
      throw new ChatRuleError(
        'Everyone in an encrypted group needs a device that can read it. Whoever wants to join has to open the newest version of Huginn first.',
        'keys',
      );
    }
  }

  /** The next message has to be encrypted for the people who are in the group now. */
  private async keysFollow(
    manager: EntityManager,
    chatId: number,
    gone: number[],
  ) {
    await manager.increment(MlsGroup, { chatId }, 'membersVersion', 1);
    if (gone.length) {
      await manager.query(
        `DELETE FROM mls_welcome w USING device d
          WHERE w."deviceId" = d.id AND w."chatId" = $1 AND d."userId" = ANY($2)`,
        [chatId, gone],
      );
    }
  }

  /** Kept with the line, so it still reads properly after those people have gone. */
  private async names(manager: EntityManager, events: SystemEvent[]) {
    const ids = events.flatMap((e) => [
      e.actorId,
      ...('userId' in e ? [e.userId] : []),
      ...('userIds' in e ? e.userIds : []),
    ]);
    const users = await manager.find(User, { where: { Id: In(ids) } });
    return Object.fromEntries(
      users.map((u) => [u.Id, u.displayName || u.username]),
    );
  }

  private async context(
    manager: EntityManager,
    userId: number,
    chatId: number,
  ): Promise<Context> {
    if (!Number.isInteger(chatId)) {
      throw new ChatRuleError("You're not a member of that group.");
    }
    // One change to a group at a time, so two admins can't act on a stale member list.
    await this.chats.lockChats(manager, [chatId]);
    const chat = await manager.findOne(Chat, { where: { id: chatId } });
    const members = await manager.find(ChatMember, {
      where: { chatId, status: 'active' },
    });
    const me = members.find((m) => m.userId === userId);
    if (!chat || chat.kind !== 'group' || chat.deletedAt || !me) {
      throw new ChatRuleError("You're not a member of that group.");
    }
    return { manager, chat, me, members };
  }

  private require(ctx: Context, action: GroupAction, target?: MemberRole) {
    if (!can(action, ctx.me.role, ctx.chat, target)) {
      throw denied();
    }
  }

  private other(ctx: Context, userId: number): ChatMember {
    const member = ctx.members.find((m) => m.userId === userId);
    if (!member || member.userId === ctx.me.userId) {
      throw new ChatRuleError("That person isn't in the group.");
    }
    return member;
  }

  private async out(
    manager: EntityManager,
    chatId: number,
    userId: number,
    status: 'left' | 'removed',
  ) {
    await manager.update(
      ChatMember,
      { chatId, userId },
      {
        status,
        role: 'member',
        leftAt: new Date(),
        pinnedAt: null,
        pinOrder: null,
        markedUnread: false,
      },
    );
  }
}
