import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import { IPublicUser } from '../entities/user.interface';

export interface AccountDeleted {
  /** What is left of them: "Deleted account". */
  user: IPublicUser;
  /** The people who knew them. */
  audience: number[];
  /** Recorded updates to push, as the chat module made them (Addressed[]). */
  updates: unknown[];
}

/** Lets the chat gateway hear about profile changes made over HTTP, without a module cycle. */
@Injectable()
export class UserEventsService {
  readonly profileUpdated = new Subject<IPublicUser>();
  readonly accountDeleted = new Subject<AccountDeleted>();
}
