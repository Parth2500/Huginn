import { MigrationInterface, QueryRunner } from 'typeorm';

export class DeviceTokens1797300000000 implements MigrationInterface {
  name = 'DeviceTokens1797300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "device_token" ("id" SERIAL NOT NULL, "userId" integer NOT NULL, "sessionId" uuid NOT NULL, "token" character varying(4096) NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_device_token" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_device_token_userId" ON "device_token" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_device_token_sessionId" ON "device_token" ("sessionId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_device_token_token" ON "device_token" ("token")`,
    );
    await queryRunner.query(
      `ALTER TABLE "device_token" ADD CONSTRAINT "FK_device_token_user" FOREIGN KEY ("userId") REFERENCES "user"("Id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "device_token" ADD CONSTRAINT "FK_device_token_session" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "device_token"`);
  }
}
