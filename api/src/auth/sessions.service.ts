import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { Subject } from 'rxjs';
import { Repository } from 'typeorm';
import { IUser } from 'src/user/entities/user.interface';
import {
  IUserService,
  UserToken,
} from 'src/user/services/iservices/user.service.interface';
import { Session } from './session.entity';

/** A session ends after this long without use... */
export const SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
/** ...and after this long regardless, so a stolen cookie can't be kept alive forever. */
export const SESSION_MAX_MS = 90 * 24 * 60 * 60 * 1000;
/** Use is recorded at most this often, so ordinary traffic doesn't write on every request. */
const TOUCH_EVERY_MS = 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export interface ResolvedSession {
  session: Session;
  user: IUser;
  /** The expiry moved forward, so the cookie should be sent again with the new lifetime. */
  extended: boolean;
}

/** Server-side sessions behind the cookie. Providers prove who someone is; this keeps them signed in. */
@Injectable()
export class SessionsService implements OnModuleInit, OnModuleDestroy {
  /** Ids of sessions that just ended, so the chat gateway can disconnect their sockets. */
  readonly ended = new Subject<string>();
  private pruneTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    @InjectRepository(Session)
    private readonly sessions: Repository<Session>,
    @Inject(UserToken) private readonly userService: IUserService,
  ) {}

  onModuleInit() {
    this.pruneTimer = setInterval(
      () => void this.prune().catch(() => {}),
      PRUNE_EVERY_MS,
    );
    this.pruneTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.pruneTimer);
  }

  async create(
    userId: number,
    provider: string,
    details: { userAgent?: string; providerData?: unknown } = {},
  ): Promise<{ token: string; session: Session }> {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const session = await this.sessions.save(
      this.sessions.create({
        tokenHash: hashToken(token),
        userId,
        provider,
        providerData: details.providerData ?? null,
        userAgent: details.userAgent?.slice(0, 200) ?? null,
        lastUsedAt: now,
        expiresAt: this.expiry(now, now),
      }),
    );
    return { token, session };
  }

  /** The session and person behind a cookie token, or null if it's unknown or has expired. */
  async resolve(
    token: string | undefined,
    now = new Date(),
  ): Promise<ResolvedSession | null> {
    if (!token) {
      return null;
    }
    const session = await this.sessions.findOne({
      where: { tokenHash: hashToken(token) },
    });
    if (!session) {
      return null;
    }
    if (session.expiresAt <= now) {
      await this.end('s.id = $1', session.id);
      return null;
    }
    const user = await this.userService.findByIdPromise(session.userId);
    if (!user || user.deletedAt) {
      return null;
    }
    let extended = false;
    if (now.getTime() - session.lastUsedAt.getTime() >= TOUCH_EVERY_MS) {
      session.lastUsedAt = now;
      session.expiresAt = this.expiry(session.createdAt, now);
      await this.sessions.update(session.id, {
        lastUsedAt: session.lastUsedAt,
        expiresAt: session.expiresAt,
      });
      extended = true;
    }
    return { session, user, extended };
  }

  /** The person's signed-in devices, most recently used first. */
  list(userId: number): Promise<Session[]> {
    return this.sessions.find({
      where: { userId },
      order: { lastUsedAt: 'DESC' },
    });
  }

  /** Signs one of the person's own sessions out. False when it isn't theirs. */
  async revokeOwned(userId: number, id: string): Promise<boolean> {
    const session = await this.sessions.findOneBy({ id, userId });
    if (!session) {
      return false;
    }
    await this.revoke(session);
    return true;
  }

  /** Signs out every session of the person but this one. Returns how many ended. */
  async revokeOthers(userId: number, keepId: string): Promise<number> {
    const others = (await this.list(userId)).filter((s) => s.id !== keepId);
    for (const session of others) {
      await this.revoke(session);
    }
    return others.length;
  }

  async revoke(session: Session) {
    await this.end('s.id = $1', session.id);
    this.ended.next(session.id);
  }

  /**
   * Ends every session that the provider's session `sid` started (a back-channel logout), and
   * their sockets. Returns how many ended. An unknown `sid` ends nothing.
   */
  async revokeByProviderSid(provider: string, sid: string): Promise<number> {
    const found = await this.sessions
      .createQueryBuilder('session')
      .where('session.provider = :provider', { provider })
      .andWhere(`session.providerData ->> 'sid' = :sid`, { sid })
      .getMany();
    for (const session of found) {
      await this.revoke(session);
    }
    return found.length;
  }

  async prune(now = new Date()): Promise<number> {
    return this.end('s."expiresAt" < $1', now);
  }

  /**
   * Deletes sessions, and has the next message in each encrypted group of theirs made without the
   * devices that were signed in with them (architecture.md §7.4). Returns how many ended.
   */
  private async end(which: string, value: string | Date): Promise<number> {
    const [{ count }]: { count: number }[] = await this.sessions.query(
      `WITH gone AS (DELETE FROM session s WHERE ${which} RETURNING s.id),
       groups AS (
         SELECT g."chatId" FROM mls_group g
          WHERE g."chatId" IN (
            SELECT m."chatId" FROM chat_member m
              JOIN device d ON d."userId" = m."userId"
              JOIN gone ON gone.id = d."sessionId"
             WHERE m.status = 'active')
          ORDER BY g."chatId" FOR UPDATE
       ), raised AS (
         UPDATE mls_group g SET "membersVersion" = g."membersVersion" + 1
           FROM groups WHERE g."chatId" = groups."chatId"
       )
       SELECT count(*)::int AS count FROM gone`,
      [value],
    );
    return count;
  }

  private expiry(createdAt: Date, now: Date) {
    return new Date(
      Math.min(
        now.getTime() + SESSION_IDLE_MS,
        createdAt.getTime() + SESSION_MAX_MS,
      ),
    );
  }
}
