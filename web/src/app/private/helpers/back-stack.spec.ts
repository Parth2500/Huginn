import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { backStack } from './back-stack';

describe('backStack', () => {
  const press = () => window.dispatchEvent(new PopStateEvent('popstate'));
  afterEach(() => vi.restoreAllMocks());

  it('keeps one entry per layer, closes the top one on back, and survives a refusal', () => {
    const push = vi.spyOn(history, 'pushState').mockImplementation(() => undefined);
    const go = vi.spyOn(history, 'go').mockImplementation(() => undefined);
    const depth = signal(0);
    let refuse = false;
    TestBed.runInInjectionContext(() => backStack(depth, () => refuse || depth.update((d) => d - 1)));

    depth.set(2);
    TestBed.tick();
    expect(push).toHaveBeenCalledTimes(2);

    press();
    expect(depth()).toBe(1);

    refuse = true;
    press();
    expect(depth()).toBe(1);
    expect(push).toHaveBeenCalledTimes(2); // not from the back press: Android would skip it
    window.dispatchEvent(new MouseEvent('click'));
    expect(push).toHaveBeenCalledTimes(3); // the next tap puts it back

    depth.set(0); // closed from the screen itself
    TestBed.tick();
    expect(go).toHaveBeenCalledWith(-1);
    press(); // that was ours: nothing else closes
    expect(depth()).toBe(0);
  });
});
