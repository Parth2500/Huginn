import { IUser } from './entities/user.interface';

/** Runs SQL: a DataSource, a Repository or a transaction's EntityManager. */
interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<any>;
}

/**
 * Takes away the photos these people don't show (product-spec.md §5.4). With a `viewerId`,
 * "Contacts" means sharing an active chat with that person, and your own photo always shows.
 * Without one, the answer goes to everyone in a chat with them, so only "Nobody" hides it.
 */
export async function withPhotoPrivacy<T extends IUser>(
  db: Queryable,
  users: T[],
  viewerId?: number,
): Promise<T[]> {
  const ids = users.filter((u) => u.avatarUrl).map((u) => u.Id);
  if (ids.length === 0) {
    return users;
  }
  const rows: { userId: number }[] = await db.query(
    `SELECT s."userId" FROM user_settings s
      WHERE s."userId" = ANY($1) AND s."userId" IS DISTINCT FROM $2::int
        AND (s."photoVisibility" = 'nobody'
          OR (s."photoVisibility" = 'contacts' AND $2::int IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM chat_member x JOIN chat_member y ON y."chatId" = x."chatId"
             WHERE x."userId" = s."userId" AND y."userId" = $2::int
               AND x.status = 'active' AND y.status = 'active')))`,
    [ids, viewerId ?? null],
  );
  const hidden = new Set(rows.map((r) => r.userId));
  return users.map((u) => (hidden.has(u.Id) ? { ...u, avatarUrl: null } : u));
}
