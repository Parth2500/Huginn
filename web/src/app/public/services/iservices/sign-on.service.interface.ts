import { InjectionToken } from '@angular/core';
import { Observable } from 'rxjs';
import { SearchAnswer } from 'src/app/models/search.interface';
import { IUser } from 'src/app/models/user.interface';

export interface ISignOnService {
  createUser(user: IUser): Observable<IUser>;
  findByUsername(username: string): Observable<IUser | null>;
  searchUsers(query: string): Observable<IUser[]>;
  search(query: string, limit: number): Observable<SearchAnswer>;
}

export const SignOnToken = new InjectionToken<ISignOnService>('ISignOnService');
