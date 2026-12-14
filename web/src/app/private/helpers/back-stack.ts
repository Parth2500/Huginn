import { DestroyRef, Signal, effect, inject, untracked } from '@angular/core';

/**
 * Makes the system back button close screens that have no URL of their own: one history entry
 * per open layer. `up` closes the top one, or keeps it (to ask first). Call in an injection context.
 *
 * Android skips entries added without a tap, so after a refusal they're restored on the next
 * click, never from the back press itself. A screen that asks should count one spare layer.
 */
export function backStack(depth: Signal<number>, up: () => void) {
  let pushed = 0;
  /** The next popstate is our own `history.go`, not the person pressing back. */
  let ours = false;

  const sync = () => {
    const want = depth();
    while (pushed < want) {
      history.pushState({ ...history.state, layer: ++pushed }, '');
    }
    if (want < pushed) {
      ours = true;
      history.go(want - pushed);
      pushed = want;
    }
  };

  const onPop = () => {
    if (ours) {
      ours = false;
      untracked(sync);
    } else if (pushed > 0) {
      pushed--;
      untracked(up);
    }
  };
  const onClick = () => !ours && untracked(sync);

  // A reload keeps the old entries but not the screens: step back out of them.
  const stale: number | undefined = history.state?.layer;
  if (stale) {
    ours = true;
    history.go(-stale);
  }

  window.addEventListener('popstate', onPop);
  window.addEventListener('click', onClick);
  inject(DestroyRef).onDestroy(() => {
    window.removeEventListener('popstate', onPop);
    window.removeEventListener('click', onClick);
  });
  effect(() => {
    depth();
    untracked(() => !ours && sync());
  });
}
