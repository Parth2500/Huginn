import { MigrationInterface, QueryRunner } from 'typeorm';

export class SavedMessages1798900000000 implements MigrationInterface {
  name = 'SavedMessages1798900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "saved_message" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "messageId" integer NOT NULL,
        "savedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "FK_3d970037ac2d589310bc27b3008" FOREIGN KEY ("userId")
          REFERENCES "user"("Id") ON DELETE CASCADE,
        CONSTRAINT "FK_e2517edcb68d5a60822a6d4742d" FOREIGN KEY ("messageId")
          REFERENCES "message"("id") ON DELETE CASCADE
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "saved_message_once" ON "saved_message" ("userId", "messageId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "saved_message_list" ON "saved_message" ("userId", "id")`,
    );
    // Deleting a message removes its saves without reading the whole table.
    await queryRunner.query(
      `CREATE INDEX "saved_message_message" ON "saved_message" ("messageId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "saved_message"`);
  }
}
