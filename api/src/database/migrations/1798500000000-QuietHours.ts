import { MigrationInterface, QueryRunner } from 'typeorm';

export class QuietHours1798500000000 implements MigrationInterface {
  name = 'QuietHours1798500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_settings"
         ADD "quietHours" boolean NOT NULL DEFAULT false,
         ADD "quietStart" character varying(5) NOT NULL DEFAULT '22:00',
         ADD "quietEnd" character varying(5) NOT NULL DEFAULT '07:00',
         ADD "quietZone" character varying(64)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_settings"
         DROP COLUMN "quietZone", DROP COLUMN "quietEnd",
         DROP COLUMN "quietStart", DROP COLUMN "quietHours"`,
    );
  }
}
