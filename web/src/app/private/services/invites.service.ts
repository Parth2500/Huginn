import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { isUnreachable } from 'src/app/core/auth.service';
import { GroupInvite, InviteExpiry, InvitePreview, JoinRequest } from 'src/app/models/chat.interface';

/** Invite links (product-spec.md §4.9), over REST: the join page has no socket. */
@Injectable({ providedIn: 'root' })
export class InvitesService {
  private readonly http = inject(HttpClient);

  /** For the group's admins: the links that work, and the people waiting. */
  list(chatId: number) {
    return firstValueFrom(
      this.http.get<{ invites: GroupInvite[]; requests: JoinRequest[] }>(`api/chats/${chatId}/invites`),
    );
  }

  create(chatId: number, options: { expiresIn: InviteExpiry | null; needsApproval: boolean }) {
    return firstValueFrom(this.http.post<GroupInvite>(`api/chats/${chatId}/invites`, options));
  }

  revoke(chatId: number, inviteId: number) {
    return firstValueFrom(this.http.delete<void>(`api/chats/${chatId}/invites/${inviteId}`));
  }

  decide(chatId: number, userId: number, letIn: boolean) {
    return firstValueFrom(
      this.http.request<void>(letIn ? 'POST' : 'DELETE', `api/chats/${chatId}/join-requests/${userId}`),
    );
  }

  preview(code: string) {
    return firstValueFrom(this.http.get<InvitePreview>(`api/invites/${encodeURIComponent(code)}`));
  }

  join(code: string) {
    return firstValueFrom(this.http.post<InvitePreview>(`api/invites/${encodeURIComponent(code)}/join`, {}));
  }
}

/** The link to send to people. */
export const inviteUrl = (code: string) => new URL(`join/${code}`, document.baseURI).href;

/** Why a request failed, fit to show. */
export function inviteError(error: unknown): string {
  if (isUnreachable(error)) {
    return "You're offline. Try again when the connection is back.";
  }
  const message = (error as HttpErrorResponse).error?.message;
  return typeof message === 'string' ? message : 'Something went wrong. Try again.';
}
