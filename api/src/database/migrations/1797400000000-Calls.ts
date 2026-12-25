import { MigrationInterface, QueryRunner } from 'typeorm';

export class Calls1797400000000 implements MigrationInterface {
  name = 'Calls1797400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "call" ("id" SERIAL NOT NULL, "chatId" integer NOT NULL, "callerId" integer NOT NULL, "calleeId" integer NOT NULL, "state" character varying(8) NOT NULL DEFAULT 'ringing', "reason" character varying(10), "startedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "answeredAt" TIMESTAMP WITH TIME ZONE, "endedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_call" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_call_callerId" ON "call" ("callerId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_call_calleeId" ON "call" ("calleeId")`,
    );
    await queryRunner.query(
      `ALTER TABLE "call" ADD CONSTRAINT "FK_call_chat" FOREIGN KEY ("chatId") REFERENCES "chat"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_settings" ADD "callPolicy" character varying(8) NOT NULL DEFAULT 'contacts'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_settings" DROP COLUMN "callPolicy"`,
    );
    await queryRunner.query(`DROP TABLE "call"`);
  }
}
