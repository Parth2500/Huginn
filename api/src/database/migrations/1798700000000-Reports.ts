import { MigrationInterface, QueryRunner } from 'typeorm';

export class Reports1798700000000 implements MigrationInterface {
  name = 'Reports1798700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "report" ("id" SERIAL NOT NULL, "reporterId" integer, "personId" integer, "groupId" integer, "reason" character varying(20) NOT NULL, "note" character varying(500), "messages" jsonb NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "closedAt" TIMESTAMP WITH TIME ZONE, "closedById" integer, "outcome" character varying(10), CONSTRAINT "PK_report" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_report_closedAt_id" ON "report" ("closedAt", "id")`,
    );
    for (const [name, column, target, gone] of [
      ['reporter', 'reporterId', '"user"("Id")', 'SET NULL'],
      ['person', 'personId', '"user"("Id")', 'CASCADE'],
      ['group', 'groupId', '"chat"("id")', 'SET NULL'],
      ['closedBy', 'closedById', '"user"("Id")', 'SET NULL'],
    ]) {
      await queryRunner.query(
        `ALTER TABLE "report" ADD CONSTRAINT "FK_report_${name}" FOREIGN KEY ("${column}") REFERENCES ${target} ON DELETE ${gone}`,
      );
    }
    await queryRunner.query(
      `CREATE TABLE "moderator" ("userId" integer NOT NULL, CONSTRAINT "PK_moderator" PRIMARY KEY ("userId"), CONSTRAINT "FK_moderator_user" FOREIGN KEY ("userId") REFERENCES "user"("Id") ON DELETE CASCADE)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "moderator"`);
    await queryRunner.query(`DROP TABLE "report"`);
  }
}
