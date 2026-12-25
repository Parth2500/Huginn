import { Signal, computed, effect, inject } from '@angular/core';
import { ChatService } from '../services/chat.service';
import { PresenceWatches } from '../services/presence-watches';
import { dayAndTime } from './time-words';

/** Watches these people's presence for as long as the caller lives. Call in an injection context. */
export function watchPresence(userIds: Signal<number[]>) {
  const watches = inject(PresenceWatches);
  effect((onCleanup) => onCleanup(watches.watch(userIds())));
}

/**
 * Someone's presence in words, live while you look at them (product-spec.md §5.4): "online",
 * "last seen today at 14:02", or null when they or you don't share it. Call in an injection
 * context.
 */
export function keepPresence(userId: Signal<number | undefined>): Signal<string | null> {
  const chatService = inject(ChatService);
  watchPresence(
    computed(() => {
      const id = userId();
      return id === undefined ? [] : [id];
    }),
  );
  return computed(() => {
    const id = userId();
    if (id === undefined) {
      return null;
    }
    if (chatService.onlineIds().has(id)) {
      return 'online';
    }
    const at = chatService.lastSeen().get(id);
    return at ? `last seen ${dayAndTime(at)}` : null;
  });
}
