import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { ClaimLimiter } from './claim-limiter';
import { Device } from './device.entity';
import { KeyPackage } from './key-package.entity';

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
  /** Null when the device has run out, so the caller knows it is being left out. */
  keyPackage: string | null;
}

/** The server's part of MLS key handling: which devices exist, and their one-time key packages. */
@Injectable()
export class EncryptionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly limiter: ClaimLimiter,
  ) {}

  /** Makes this session's device known, or takes back the one this install had before. */
  register(userId: number, sessionId: string, deviceId?: number) {
    return this.dataSource.transaction(async (manager) => {
      if (deviceId) {
        const known = await manager.findOne(Device, {
          where: { id: deviceId, userId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!known) {
          throw new NotFoundException('That device is not registered.');
        }
        if (known.sessionId !== sessionId) {
          await manager.update(Device, { sessionId }, { sessionId: null });
          await manager.update(Device, { id: deviceId }, { sessionId });
        }
      } else {
        await manager.query(
          `INSERT INTO device ("userId", "sessionId") VALUES ($1, $2)
           ON CONFLICT ("sessionId") DO NOTHING`,
          [userId, sessionId],
        );
      }
      const device = await manager.findOneByOrFail(Device, { sessionId });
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

  private async countUsable(manager: EntityManager, deviceId: number) {
    const [{ count }]: { count: number }[] = await manager.query(
      `SELECT count(*)::int AS count FROM key_package WHERE "deviceId" = $1 AND ${USABLE}`,
      [deviceId],
    );
    return count;
  }
}
