import { MigrationInterface, QueryRunner } from 'typeorm';

export class GroupInvites1798400000000 implements MigrationInterface {
  name = 'GroupInvites1798400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "group_invite" ("id" SERIAL NOT NULL, "chatId" integer NOT NULL, "code" character varying(32) NOT NULL, "createdById" integer, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expiresAt" TIMESTAMP WITH TIME ZONE, "needsApproval" boolean NOT NULL DEFAULT false, "revokedAt" TIMESTAMP WITH TIME ZONE, "joins" integer NOT NULL DEFAULT 0, CONSTRAINT "PK_group_invite" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d2fda0dff8f576f05bff9e511a" ON "group_invite" ("chatId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_aaeb14e9a2dade7d0fb0ee38b6" ON "group_invite" ("code")`,
    );
    await queryRunner.query(
      `ALTER TABLE "group_invite" ADD CONSTRAINT "FK_d2fda0dff8f576f05bff9e511a9" FOREIGN KEY ("chatId") REFERENCES "chat"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "group_invite" ADD CONSTRAINT "FK_bf98aba32ab56f9aa7962858af4" FOREIGN KEY ("createdById") REFERENCES "user"("Id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "group_join_request" ("chatId" integer NOT NULL, "userId" integer NOT NULL, "inviteId" integer NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "declinedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_group_join_request" PRIMARY KEY ("chatId", "userId"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "group_join_request" ADD CONSTRAINT "FK_d68449f85e3cdcd27ca5856cfd8" FOREIGN KEY ("chatId") REFERENCES "chat"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "group_join_request" ADD CONSTRAINT "FK_f23565d4250f28738b5b133dbfc" FOREIGN KEY ("userId") REFERENCES "user"("Id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "group_join_request" ADD CONSTRAINT "FK_c4e3fd22954fafa71e92f1af90b" FOREIGN KEY ("inviteId") REFERENCES "group_invite"("id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "group_join_request"`);
    await queryRunner.query(`DROP TABLE "group_invite"`);
  }
}
