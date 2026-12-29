import { MigrationInterface, QueryRunner } from 'typeorm';

export class Reactions1798300000000 implements MigrationInterface {
  name = 'Reactions1798300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "message_reaction" (
        "messageId" integer NOT NULL REFERENCES "message"("id") ON DELETE CASCADE,
        "userId" integer NOT NULL REFERENCES "user"("Id") ON DELETE CASCADE,
        "emoji" character varying(32) NOT NULL,
        "private" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        PRIMARY KEY ("messageId", "userId")
      )`,
    );
    // Deleting an account removes its reactions without reading the whole table.
    await queryRunner.query(
      `CREATE INDEX "message_reaction_user" ON "message_reaction" ("userId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "message_reaction"`);
  }
}
