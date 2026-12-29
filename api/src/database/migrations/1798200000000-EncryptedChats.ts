import { MigrationInterface, QueryRunner } from 'typeorm';

export class EncryptedChats1798200000000 implements MigrationInterface {
  name = 'EncryptedChats1798200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "message" ADD "ciphertext" bytea`);
    await queryRunner.query(
      `ALTER TABLE "message" ALTER COLUMN "body" DROP NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "mls_group" ("chatId" integer NOT NULL, "groupId" uuid NOT NULL, "epoch" integer NOT NULL, "groupInfo" bytea NOT NULL, CONSTRAINT "PK_mls_group" PRIMARY KEY ("chatId"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_mls_group_groupId" ON "mls_group" ("groupId")`,
    );
    await queryRunner.query(
      `CREATE TABLE "mls_commit" ("chatId" integer NOT NULL, "epoch" integer NOT NULL, "deviceId" integer NOT NULL, "requestId" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_mls_commit" PRIMARY KEY ("chatId", "epoch"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_mls_commit_chatId_requestId" ON "mls_commit" ("chatId", "requestId")`,
    );
    await queryRunner.query(
      `CREATE TABLE "mls_welcome" ("deviceId" integer NOT NULL, "chatId" integer NOT NULL, "welcome" bytea NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_mls_welcome" PRIMARY KEY ("deviceId", "chatId"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "mls_group" ADD CONSTRAINT "FK_mls_group_chat" FOREIGN KEY ("chatId") REFERENCES "chat"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "mls_commit" ADD CONSTRAINT "FK_mls_commit_chat" FOREIGN KEY ("chatId") REFERENCES "chat"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "mls_welcome" ADD CONSTRAINT "FK_mls_welcome_device" FOREIGN KEY ("deviceId") REFERENCES "device"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "mls_welcome" ADD CONSTRAINT "FK_mls_welcome_chat" FOREIGN KEY ("chatId") REFERENCES "chat"("id") ON DELETE CASCADE`,
    );
  }

  /** Stops if encrypted messages exist: without this version nothing could show them. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "message" ALTER COLUMN "body" SET NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "message" DROP COLUMN "ciphertext"`);
    await queryRunner.query(`DROP TABLE "mls_welcome"`);
    await queryRunner.query(`DROP TABLE "mls_commit"`);
    await queryRunner.query(`DROP TABLE "mls_group"`);
  }
}
