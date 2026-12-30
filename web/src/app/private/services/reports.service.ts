import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ChatMessage } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';

export const REPORT_REASONS = [
  { id: 'spam', label: 'Spam or a scam' },
  { id: 'harassment', label: 'Harassment or threats' },
  { id: 'impersonation', label: 'Pretending to be someone else' },
  { id: 'harmful', label: 'Harmful or illegal content' },
  { id: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['id'];
export type ReportOutcome = 'acted' | 'dismissed';

/** A report as a moderator sees it. */
export interface Report {
  id: number;
  reason: ReportReason;
  note: string | null;
  messages: {
    id: number;
    sentAt: string;
    sender: { id: number | null; username: string | null };
    text: string;
    /** False when only the reporter's device could read it (an encrypted chat). */
    verified: boolean;
  }[];
  createdAt: string;
  reporter: IUser | null;
  person: IUser | null;
  group: { id: number; title: string | null } | null;
  closed: { at: string; by: IUser | null; outcome: ReportOutcome } | null;
}

/** Reports to the server's moderators, and the moderators' list (product-spec.md §5.3). */
@Injectable({ providedIn: 'root' })
export class ReportsService {
  private readonly http = inject(HttpClient);

  /** Returns why not, or null once it's sent. */
  send(
    about: { personId: number } | { groupId: number },
    reason: ReportReason,
    note: string,
    messages: ChatMessage[],
  ): Promise<string | null> {
    return this.change('api/reports', {
      ...about,
      reason,
      note,
      messages: messages.map(({ id, text }) => ({ id, text })),
    });
  }

  access(): Promise<{ moderator: boolean; open: number }> {
    return firstValueFrom(this.http.get<{ moderator: boolean; open: number }>('api/reports/access'));
  }

  list(closed: boolean, before?: number): Promise<{ reports: Report[]; hasMore: boolean }> {
    return firstValueFrom(
      this.http.get<{ reports: Report[]; hasMore: boolean }>('api/reports', {
        params: { closed, ...(before ? { before } : {}) },
      }),
    );
  }

  close(id: number, outcome: ReportOutcome): Promise<string | null> {
    return this.change(`api/reports/${id}/close`, { outcome });
  }

  private async change(url: string, body: object): Promise<string | null> {
    try {
      await firstValueFrom(this.http.post(url, body));
      return null;
    } catch (error) {
      const { status, error: answer } = error as HttpErrorResponse;
      const message = Array.isArray(answer?.message) ? answer.message[0] : answer?.message;
      return status >= 400 && status < 500 && typeof message === 'string'
        ? message
        : "Couldn't reach the server. Check your connection and try again.";
    }
  }
}
