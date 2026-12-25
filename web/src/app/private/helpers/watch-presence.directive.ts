import { DestroyRef, Directive, ElementRef, effect, inject, input, signal } from '@angular/core';
import { PresenceWatches } from '../services/presence-watches';

/** Watches a person's presence while this element, such as their row in a list, is in view. */
@Directive({ selector: '[appWatchPresence]' })
export class WatchPresenceDirective {
  readonly appWatchPresence = input.required<number | undefined>();
  private readonly inView = signal(false);

  constructor() {
    const watches = inject(PresenceWatches);
    const observer = new IntersectionObserver((entries) => this.inView.set(entries.at(-1)!.isIntersecting));
    observer.observe(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
    effect((onCleanup) => {
      const id = this.appWatchPresence();
      if (id !== undefined && this.inView()) {
        onCleanup(watches.watch([id]));
      }
    });
  }
}
