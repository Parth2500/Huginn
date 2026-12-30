import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource, EntityManager, Not } from 'typeorm';
import { ClaimLimiter } from './claim-limiter';
import { Device } from './device.entity';
import { KeyPackage } from './key-package.entity';

/** Devices one account may keep. Beyond that, the oldest signed-out ones go. */
const MAX_DEVICES = 20;
/** Unused packages one device may keep here. */
const MAX_STORED = 100;
/**
 * Packages carry their own expiry, which the server can't read. MLS clients commonly set about
 * three months, so ones older than this are no longer handed out.
 */
const USABLE = `package IS NOT NULL AND "createdAt" > now() - interval '60 days'`;

export interface ClaimedPackage {
  userId: number;
  deviceId: number;
  /**
   * Null when the device has run out. The caller must wait or leave it out, never fall back to an
   * unencrypted chat: otherwise using up someone's packages would switch their encryption off.
   */
  keyPackage: string | null;
}

/** The server's part of MLS key handling: which devices exist, and their one-time key packages. */
@Injectable()
export class EncryptionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly limiter: ClaimLimiter,
  ) {}

  /** Signs this install's device in, and makes it known the first time. */
  register(userId: number, sessionId: string, secret: string) {
    const secretHash = createHash('sha256').update(secret).digest('hex');
    return this.dataSource.transaction(async (manager) => {
      await manager.update(
        Device,
        { sessionId, secretHash: Not(secretHash) },
        { sessionId: null },
      );
      const [device]: { id: number }[] = await manager.query(
        `INSERT INTO device ("userId", "secretHash", "sessionId") VALUES ($1, $2, $3)
         ON CONFLICT ("userId", "secretHash") DO UPDATE SET "sessionId" = EXCLUDED."sessionId"
         RETURNING id`,
        [userId, secretHash, sessionId],
      );
      // Signed-in devices are never dropped, and their number is bounded by the sessions.
      await manager.query(
        `DELETE FROM device WHERE "userId" = $1 AND "sessionId" IS NULL AND id <= (
           SELECT id FROM device WHERE "userId" = $1 ORDER BY id DESC OFFSET $2 LIMIT 1)`,
        [userId, MAX_DEVICES],
      );
      return {
        id: device.id,
        keyPackages: await this.countUsable(manager, device.id),
      };
    });
  }

  /** Stores packages for this session's device. Sending the same ones again changes nothing. */
  upload(sessionId: string, packages: string[]) {
    return this.dataSource.transaction(async (manager) => {
      const device = await manager.findOne(Device, {
        where: { sessionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!device) {
        throw new ConflictException('Register this device first.');
      }
      await manager.query(
        `UPDATE key_package SET package = NULL
          WHERE "deviceId" = $1 AND package IS NOT NULL AND NOT (${USABLE})`,
        [device.id],
      );
      await manager
        .createQueryBuilder()
        .insert()
        .into(KeyPackage)
        .values(
          packages.map((text) => {
            const bytes = Buffer.from(text, 'base64');
            return {
              deviceId: device.id,
              hash: createHash('sha256').update(bytes).digest(),
              package: bytes,
            };
          }),
        )
        .orIgnore()
        .execute();
      const keyPackages = await this.countUsable(manager, device.id);
      if (keyPackages > MAX_STORED) {
        throw new BadRequestException(
          `A device can keep ${MAX_STORED} key packages.`,
        );
      }
      return { keyPackages };
    });
  }

  /**
   * Hands out one package for every signed-in device of these people, except the device asking.
   * Someone who blocked the claimer looks the same as someone without devices.
   */
  async claim(
    claimerId: number,
    sessionId: string,
    userIds: number[],
  ): Promise<ClaimedPackage[]> {
    const people = [...new Set(userIds)];
    this.limiter.attempt(claimerId, people);
    const rows: { userId: number; deviceId: number; package: Buffer | null }[] =
      await this.dataSource.query(
        `WITH picked AS MATERIALIZED (
           SELECT d."userId", d.id AS "deviceId", k.id AS "packageId", k.package
             FROM device d
             JOIN session s ON s.id = d."sessionId" AND s."expiresAt" > now()
             LEFT JOIN LATERAL (
               SELECT id, package FROM key_package
                WHERE "deviceId" = d.id AND ${USABLE}
                ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
             ) k ON true
            WHERE d."userId" = ANY($1) AND d."sessionId" <> $2
              AND NOT EXISTS (SELECT 1 FROM block b
                WHERE b."blockerId" = d."userId" AND b."blockedId" = $3)
         ), used AS (
           UPDATE key_package SET package = NULL
            WHERE id IN (SELECT "packageId" FROM picked)
         )
         SELECT "userId", "deviceId", package FROM picked ORDER BY "deviceId"`,
        [people, sessionId, claimerId],
      );
    return rows.map((row) => ({
      userId: row.userId,
      deviceId: row.deviceId,
      keyPackage: row.package?.toString('base64') ?? null,
    }));
  }

  /** The device this session registered, if any. */
  async deviceId(sessionId: string, manager: EntityManager) {
    const device = await manager.findOneBy(Device, { sessionId });
    return device?.id ?? null;
  }

  /** The signed-in devices of these people, without those of people who blocked the viewer. */
  liveDevices(
    viewerId: number,
    userIds: number[],
    manager: EntityManager,
  ): Promise<{ id: number; userId: number }[]> {
    return manager.query(
      `SELECT d.id, d."userId" FROM device d
         JOIN session s ON s.id = d."sessionId" AND s."expiresAt" > now()
        WHERE d."userId" = ANY($1)
          AND NOT EXISTS (SELECT 1 FROM block b
            WHERE b."blockerId" = d."userId" AND b."blockedId" = $2)
        ORDER BY d.id`,
      [userIds, viewerId],
    );
  }

  /** Every signed-in device of these people. */
  devicesOf(
    userIds: number[],
    manager: EntityManager,
  ): Promise<{ id: number; userId: number }[]> {
    return manager.query(
      `SELECT d.id, d."userId" FROM device d
         JOIN session s ON s.id = d."sessionId" AND s."expiresAt" > now()
        WHERE d."userId" = ANY($1) ORDER BY d.id`,
      [userIds],
    );
  }

  private async countUsable(manager: EntityManager, deviceId: number) {
    const [{ count }]: { count: number }[] = await manager.query(
      `SELECT count(*)::int AS count FROM key_package WHERE "deviceId" = $1 AND ${USABLE}`,
      [deviceId],
    );
    return count;
  }
}
