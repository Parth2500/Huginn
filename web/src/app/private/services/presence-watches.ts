import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

/**
 * Whose presence is on screen. Everything that shows someone's online status asks for it here
 * while it's visible, and ChatService keeps the server's list the same (`presence.watch`).
 */
@Injectable({ providedIn: 'root' })
export class PresenceWatches {
  private readonly counts = new Map<number, number>();
  readonly changed = new Subject<void>();

  has(userId: number): boolean {
    return this.counts.has(userId);
  }

  /** Newest last. */
  ids(): number[] {
    return [...this.counts.keys()];
  }

  /** Returns what stops watching them again. */
  watch(userIds: number[]): () => void {
    userIds.forEach((id) => this.counts.set(id, (this.counts.get(id) ?? 0) + 1));
    this.changed.next();
    return () => {
      for (const id of userIds) {
        const left = this.counts.get(id)! - 1;
        if (left > 0) {
          this.counts.set(id, left);
        } else {
          this.counts.delete(id);
        }
      }
      this.changed.next();
    };
  }
}
