import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { toPublicUser } from 'src/user/entities/user.interface';
import { withPhotoPrivacy } from 'src/user/photo-privacy';
import { ChatRuleError, ChatsService } from './chats.service';
import {
  GroupInviteDto,
  InviteExpiry,
  InvitePreview,
  JoinRequestDto,
} from './chat.types';
import { ChatMember } from './entities/chat-member.entity';
import { Chat } from './entities/chat.entity';
import { GroupInvite } from './entities/group-invite.entity';
import { GroupJoinRequest } from './entities/group-join-request.entity';
import { GroupChange, GroupsService, MAX_MEMBERS } from './groups.service';
import { UpdatesService } from './updates.service';

/** Links that work at the same time, per group. */
const MAX_INVITES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_MS: Record<InviteExpiry, number> = {
  '1d': DAY_MS,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
};

/** The link is unknown, revoked or expired, or its group is gone. One answer for all of them. */
export class InviteGoneError extends Error {
  constructor() {
    super(
      "This invite link doesn't work any more. Ask someone in the group for a new one.",
    );
  }
}

/** Joining a group by link (product-spec.md §4.9). */
@Injectable()
export class InvitesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly chats: ChatsService,
    private readonly groups: GroupsService,
    private readonly updates: UpdatesService,
  ) {}

  // ---- For the group's admins --------------------------------------------------------------------

  /** The links that still work, newest first, and the people waiting, longest first. */
  async list(
    userId: number,
    chatId: number,
  ): Promise<{ invites: GroupInviteDto[]; requests: JoinRequestDto[] }> {
    return this.dataSource.transaction(async (manager) => {
      await this.groups.contextFor(manager, userId, chatId, 'invite');
      const invites = await this.working(manager, chatId);
      const requests = await manager.find(GroupJoinRequest, {
        where: { chatId, declinedAt: IsNull() },
        relations: { user: true },
        order: { createdAt: 'ASC' },
      });
      const people = await withPhotoPrivacy(
        manager,
        requests.map((r) => toPublicUser(r.user)),
        userId,
      );
      return {
        invites: invites.map(toInviteDto),
        requests: requests.map((r, i) => ({
          user: people[i],
          createdAt: r.createdAt,
        })),
      };
    });
  }

  async create(
    userId: number,
    chatId: number,
    input: { expiresIn?: unknown; needsApproval?: unknown },
  ): Promise<GroupInviteDto> {
    const { expiresIn = null, needsApproval = false } = input;
    if (
      expiresIn !== null &&
      !(typeof expiresIn === 'string' && Object.hasOwn(EXPIRY_MS, expiresIn))
    ) {
      throw new ChatRuleError('Choose 1 day, 7 days, 30 days or no end date.');
    }
    if (typeof needsApproval !== 'boolean') {
      throw new ChatRuleError('Say whether an admin approves each person.');
    }
    return this.dataSource.transaction(async (manager) => {
      await this.groups.contextFor(manager, userId, chatId, 'invite');
      if ((await this.working(manager, chatId)).length >= MAX_INVITES) {
        throw new ChatRuleError(
          `A group can have ${MAX_INVITES} invite links at a time. Revoke one first.`,
        );
      }
      return toInviteDto(
        await manager.save(
          manager.create(GroupInvite, {
            chatId,
            // 128 bits: nobody finds a group by guessing.
            code: randomBytes(16).toString('base64url'),
            createdById: userId,
            expiresAt: expiresIn
              ? new Date(Date.now() + EXPIRY_MS[expiresIn as InviteExpiry])
              : null,
            needsApproval,
            revokedAt: null,
            joins: 0,
          }),
        ),
      );
    });
  }

  /** The link stops working at once. People already waiting still get an answer. */
  async revoke(userId: number, chatId: number, inviteId: number) {
    await this.dataSource.transaction(async (manager) => {
      await this.groups.contextFor(manager, userId, chatId, 'invite');
      await manager.update(
        GroupInvite,
        { id: inviteId, chatId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
    });
  }

  /** Lets someone who is waiting in, or turns them down. */
  async decide(
    userId: number,
    chatId: number,
    targetId: number,
    letIn: boolean,
  ): Promise<void> {
    const change = await this.dataSource.transaction(async (manager) => {
      const { chat, members } = await this.groups.contextFor(
        manager,
        userId,
        chatId,
        'invite',
      );
      const request = await manager.findOne(GroupJoinRequest, {
        where: { chatId, userId: targetId, declinedAt: IsNull() },
      });
      if (!request) {
        throw new ChatRuleError('Another admin has already answered that.');
      }
      if (letIn) {
        return this.letIn(manager, chat, members, targetId, request.inviteId);
      }
      await manager.update(
        GroupJoinRequest,
        { chatId, userId: targetId },
        { declinedAt: new Date() },
      );
      return this.tellAdmins(manager, chatId, members);
    });
    this.groups.changed.next(change);
  }

  // ---- For the person with the link --------------------------------------------------------------

  /** What the link leads to, for someone signed in. */
  async preview(userId: number, code: string): Promise<InvitePreview> {
    const { manager } = this.dataSource;
    const invite = await this.byCode(manager, code);
    const chat = await this.liveChat(manager, invite.chatId);
    const members = await this.activeMembers(manager, chat.id);
    return this.previewOf(manager, userId, invite, chat, members);
  }

  /** Joins, or asks to. Doing it again changes nothing, so a retry is safe. */
  async join(userId: number, code: string): Promise<InvitePreview> {
    const { change, preview } = await this.dataSource.transaction(
      async (
        manager,
      ): Promise<{ change: GroupChange | null; preview: InvitePreview }> => {
        const { chatId } = await this.byCode(manager, code);
        await this.chats.lockChats(manager, [chatId]);
        // Someone deleting their account on another device can't join while it happens.
        if (!(await this.chats.holdPeople(manager, [userId]))) {
          throw new InviteGoneError();
        }
        // Read again under the lock: it may have been revoked while we waited.
        const invite = await this.byCode(manager, code);
        const chat = await this.liveChat(manager, chatId);
        const members = await this.activeMembers(manager, chatId);
        const before = await this.previewOf(
          manager,
          userId,
          invite,
          chat,
          members,
        );
        if (before.state !== 'open') {
          return { change: null, preview: before };
        }
        if (!before.needsApproval) {
          return {
            change: await this.letIn(manager, chat, members, userId, invite.id),
            preview: {
              ...before,
              state: 'member',
              memberCount: before.memberCount + 1,
            },
          };
        }
        // Said now, not when an admin tries to let them in.
        await this.groups.requireKeys(manager, chatId, [userId]);
        await manager.upsert(
          GroupJoinRequest,
          {
            chatId,
            userId,
            inviteId: invite.id,
            createdAt: new Date(),
            declinedAt: null,
          },
          ['chatId', 'userId'],
        );
        return {
          change: await this.tellAdmins(manager, chatId, members),
          preview: { ...before, state: 'waiting' },
        };
      },
    );
    if (change) {
      this.groups.changed.next(change);
    }
    return preview;
  }

  // ----

  private async letIn(
    manager: EntityManager,
    chat: Chat,
    members: ChatMember[],
    userId: number,
    inviteId: number,
  ): Promise<GroupChange> {
    await this.groups.admit(manager, chat, members, [userId]);
    await manager.increment(GroupInvite, { id: inviteId }, 'joins', 1);
    return this.groups.record(manager, chat.id, {
      events: [{ type: 'group.joined', actorId: userId }],
      joined: [userId],
    });
  }

  /** The number of people waiting changed: each admin gets the chat again, with the new number. */
  private async tellAdmins(
    manager: EntityManager,
    chatId: number,
    members: ChatMember[],
  ): Promise<GroupChange> {
    const admins = members
      .filter((m) => m.role !== 'member')
      .map((m) => m.userId);
    return {
      chatId,
      updates: await this.updates.append(
        manager,
        await this.chats.announceNew(manager, chatId, admins),
      ),
      joined: [],
      gone: [],
      memberIds: members.map((m) => m.userId),
    };
  }

  private async previewOf(
    manager: EntityManager,
    userId: number,
    invite: GroupInvite,
    chat: Chat,
    members: ChatMember[],
  ): Promise<InvitePreview> {
    const where = { chatId: chat.id, userId };
    const own = await manager.findOne(ChatMember, { where });
    const request = await manager.findOne(GroupJoinRequest, { where });
    // An admin removed them once, so an admin decides whether they come back.
    const needsApproval = invite.needsApproval || own?.status === 'removed';
    let state: InvitePreview['state'] = 'open';
    if (own?.status === 'active') {
      state = 'member';
    } else if (request && !request.declinedAt && needsApproval) {
      // Waiting on another link doesn't hold them back from one that lets anyone in.
      state = 'waiting';
    } else if (request?.inviteId === invite.id) {
      state = 'declined';
    } else if (members.length >= MAX_MEMBERS) {
      state = 'full';
    }
    return {
      chatId: chat.id,
      title: chat.title,
      avatarUrl: chat.avatarUrl,
      memberCount: members.length,
      needsApproval,
      state,
    };
  }

  private async byCode(manager: EntityManager, code: string) {
    const invite = await manager.findOne(GroupInvite, { where: { code } });
    if (!invite || !works(invite)) {
      throw new InviteGoneError();
    }
    return invite;
  }

  private async liveChat(manager: EntityManager, chatId: number) {
    const chat = await manager.findOne(Chat, {
      where: { id: chatId, deletedAt: IsNull() },
    });
    if (!chat) {
      throw new InviteGoneError();
    }
    return chat;
  }

  private activeMembers(manager: EntityManager, chatId: number) {
    return manager.find(ChatMember, { where: { chatId, status: 'active' } });
  }

  private async working(manager: EntityManager, chatId: number) {
    const invites = await manager.find(GroupInvite, {
      where: { chatId, revokedAt: IsNull() },
      order: { id: 'DESC' },
    });
    return invites.filter(works);
  }
}

const works = (invite: GroupInvite) =>
  !invite.revokedAt &&
  (!invite.expiresAt || invite.expiresAt.getTime() > Date.now());

const toInviteDto = (invite: GroupInvite): GroupInviteDto => ({
  id: invite.id,
  code: invite.code,
  createdAt: invite.createdAt,
  expiresAt: invite.expiresAt,
  needsApproval: invite.needsApproval,
  joins: invite.joins,
});
