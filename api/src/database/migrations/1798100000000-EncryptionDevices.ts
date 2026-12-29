import { MigrationInterface, QueryRunner } from 'typeorm';

export class EncryptionDevices1798100000000 implements MigrationInterface {
  name = 'EncryptionDevices1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "device" ("id" SERIAL NOT NULL, "userId" integer NOT NULL, "secretHash" character(64) NOT NULL, "sessionId" uuid, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_device" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_device_userId_secretHash" ON "device" ("userId", "secretHash")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_device_sessionId" ON "device" ("sessionId")`,
    );
    await queryRunner.query(
      `CREATE TABLE "key_package" ("id" SERIAL NOT NULL, "deviceId" integer NOT NULL, "hash" bytea NOT NULL, "package" bytea, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_key_package" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_key_package_deviceId_hash" ON "key_package" ("deviceId", "hash")`,
    );
    await queryRunner.query(
      `ALTER TABLE "device" ADD CONSTRAINT "FK_device_user" FOREIGN KEY ("userId") REFERENCES "user"("Id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "device" ADD CONSTRAINT "FK_device_session" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "key_package" ADD CONSTRAINT "FK_key_package_device" FOREIGN KEY ("deviceId") REFERENCES "device"("id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "key_package"`);
    await queryRunner.query(`DROP TABLE "device"`);
  }
}
