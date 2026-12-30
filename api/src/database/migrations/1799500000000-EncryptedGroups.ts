import { MigrationInterface, QueryRunner } from 'typeorm';

/** Encrypted groups: which set of members a message was encrypted for. */
export class EncryptedGroups1799500000000 implements MigrationInterface {
  name = 'EncryptedGroups1799500000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "mls_group" ADD "membersVersion" integer NOT NULL DEFAULT 1`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "mls_group" DROP COLUMN "membersVersion"`,
    );
  }
}
