export interface IUser {
  Id?: number;
  username?: string;
  usernameKey?: string;
  displayName?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  created_at?: Date;
  /** Private: only in the owner's own profile. */
  email?: string | null;
  password?: string | null;
  deletedAt?: Date | null;
}

/** What anyone may see about a user. */
export interface IPublicUser {
  Id: number;
  username: string;
  displayName: string | null;
  bio?: string | null;
  avatarUrl: string | null;
  created_at?: Date;
  online?: boolean;
  /** Set, to true, once the person has deleted their account. */
  deleted?: true;
}

export const DELETED_NAME = 'Deleted account';

export function toPublicUser(user: IUser, withBio = false): IPublicUser {
  if (user.deletedAt) {
    return {
      Id: user.Id,
      username: user.username,
      displayName: DELETED_NAME,
      avatarUrl: null,
      deleted: true,
    };
  }
  return {
    Id: user.Id,
    username: user.username,
    displayName: user.displayName ?? null,
    avatarUrl: user.avatarUrl ?? null,
    ...(withBio ? { bio: user.bio ?? null, created_at: user.created_at } : {}),
  };
}
