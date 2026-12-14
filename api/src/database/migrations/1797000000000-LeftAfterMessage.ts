import { MigrationInterface, QueryRunner } from 'typeorm';

export class LeftAfterMessage1797000000000 implements MigrationInterface {
  name = 'LeftAfterMessage1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "chat_member" ADD "leftAfterMessageId" integer',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "chat_member" DROP COLUMN "leftAfterMessageId"',
    );
  }
}
