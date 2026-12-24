import { IUser } from './user.interface';

/** The groups of the search results, in the order they show (product-spec.md §2.1). */
export type SearchSection = 'contacts' | 'groups' | 'people';

/** One of your groups, as `GET /api/search` returns it. */
export interface FoundGroup {
  id: number;
  title: string | null;
  avatarUrl: string | null;
  /** How many people are in it, you included. */
  members: number;
}

export interface SearchLists {
  contacts: IUser[];
  groups: FoundGroup[];
  people: IUser[];
}

/** `GET /api/search`: up to `limit` of each, and whether there are more. */
export interface SearchAnswer extends SearchLists {
  hasMore: Record<SearchSection, boolean>;
}
