import { MigrationInterface, QueryRunner } from 'typeorm';

export class MemberActivity1798800000000 implements MigrationInterface {
  name = 'MemberActivity1798800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "chat_member" ADD "activityAt" TIMESTAMP WITH TIME ZONE`,
    );
    // Chats that someone blocked has moved already go back to the last message that was shown.
    await queryRunner.query(
      `UPDATE "chat_member" m
          SET "activityAt" = COALESCE(
                (SELECT date_trunc('milliseconds', MAX(msg."createdAt")) FROM "message" msg
                  WHERE msg."chatId" = m."chatId"
                    AND NOT EXISTS (SELECT 1 FROM "message_hidden" h
                                     WHERE h."messageId" = msg.id AND h."userId" = m."userId")),
                c."createdAt")
         FROM "chat" c
         JOIN "message" last ON last.id = c."lastMessageId"
        WHERE c.id = m."chatId" AND c.kind = 'direct'
          AND EXISTS (SELECT 1 FROM "block" b
                       WHERE b."blockerId" = m."userId" AND b."blockedId" = last."senderId")
          AND EXISTS (SELECT 1 FROM "message_hidden" h
                       WHERE h."messageId" = last.id AND h."userId" = m."userId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "chat_member" DROP COLUMN "activityAt"`,
    );
  }
}
