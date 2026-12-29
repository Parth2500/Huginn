/**
 * Chooses who may read reports:
 *   node dist/moderators.js            lists them
 *   node dist/moderators.js add maya
 *   node dist/moderators.js remove maya
 */
import dataSource from './database/data-source';
import { usernameKey } from './user/username.policy';

async function main([action, username]: string[]) {
  await dataSource.initialize();
  try {
    if (action === 'add' || action === 'remove') {
      const [user] = await dataSource.query<{ Id: number }[]>(
        `SELECT "Id" FROM "user" WHERE "usernameKey" = $1`,
        [usernameKey(username?.replace(/^@/, '') ?? '')],
      );
      if (!user) {
        throw new Error(
          `Nobody here is called ${username ?? '(no name given)'}.`,
        );
      }
      await dataSource.query(
        action === 'add'
          ? `INSERT INTO moderator ("userId") VALUES ($1) ON CONFLICT DO NOTHING`
          : `DELETE FROM moderator WHERE "userId" = $1`,
        [user.Id],
      );
    } else if (action) {
      throw new Error('Use add or remove, and a username.');
    }
    const all = await dataSource.query<{ username: string }[]>(
      `SELECT u.username FROM moderator m JOIN "user" u ON u."Id" = m."userId" ORDER BY 1`,
    );
    console.log(
      `Moderators: ${all.map((m) => `@${m.username}`).join(', ') || 'nobody'}`,
    );
  } finally {
    await dataSource.destroy();
  }
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
