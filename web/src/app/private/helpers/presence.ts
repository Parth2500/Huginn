import { Signal, computed, effect, inject, untracked } from '@angular/core';
import { ChatService } from '../services/chat.service';
import { dayAndTime } from './time-words';

/**
 * Someone's presence in words while you look at them (product-spec.md §5.4): "online",
 * "last seen today at 14:02", or null when they or you don't share it. Last seen is asked for
 * when they come on screen, and again whenever what you know goes out of date. Call in an
 * injection context.
 */
export function keepPresence(userId: Signal<number | undefined>): Signal<string | null> {
  const chatService = inject(ChatService);
  effect(() => {
    const id = userId();
    if (
      id !== undefined &&
      chatService.connection() === 'online' &&
      !chatService.onlineIds().has(id) &&
      !chatService.lastSeen().has(id)
    ) {
      untracked(() => void chatService.loadPresence(id));
    }
  });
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
