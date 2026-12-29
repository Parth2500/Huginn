import { MigrationInterface, QueryRunner } from 'typeorm';

export class Reactions1798300000000 implements MigrationInterface {
  name = 'Reactions1798300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "message_reaction" (
        "messageId" integer NOT NULL,
        "userId" integer NOT NULL,
        "emoji" character varying(32) NOT NULL,
        "private" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        PRIMARY KEY ("messageId", "userId"),
        CONSTRAINT "FK_4418b4dacb57158842838039f30" FOREIGN KEY ("messageId")
          REFERENCES "message"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_2773f1753769d807ebbd2aa11df" FOREIGN KEY ("userId")
          REFERENCES "user"("Id") ON DELETE CASCADE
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
