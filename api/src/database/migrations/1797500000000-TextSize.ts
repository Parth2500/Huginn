import { MigrationInterface, QueryRunner } from 'typeorm';

export class TextSize1797500000000 implements MigrationInterface {
  name = 'TextSize1797500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_settings" ADD "textSize" character varying(7) NOT NULL DEFAULT 'default'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_settings" DROP COLUMN "textSize"`,
    );
  }
}
