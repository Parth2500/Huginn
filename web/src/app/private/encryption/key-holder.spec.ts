import { KeyHolder } from './key-holder';

/** Enough of the Web Locks API: one holder at a time, in order. */
class FakeLocks {
  private last: Promise<unknown> = Promise.resolve();
  waiting = 0;
  request(_name: string, work: () => Promise<unknown>) {
    this.waiting++;
    const run = this.last.then(() => {
      this.waiting--;
      return work();
    });
    this.last = run.catch(() => undefined);
    return run;
  }
  query = async () => ({ pending: Array.from({ length: this.waiting }, () => ({ name: 'huginn-keys' })), held: [] });
}

describe('KeyHolder', () => {
  let locks: FakeLocks;

  beforeEach(() => {
    locks = new FakeLocks();
    vi.stubGlobal('navigator', { locks });
    vi.stubGlobal('BroadcastChannel', class {
      postMessage() {}
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lets someone sign in while the last person was still waiting for another tab', async () => {
    let letGo!: () => void;
    void locks.request('huginn-keys', () => new Promise<void>((done) => (letGo = done)));
    await Promise.resolve();
    const holder = new KeyHolder();

    const old = holder.use(async () => 'old');
    const refused = expect(old).rejects.toThrow('Signed out');
    holder.close();
    const next = holder.use(async () => 'next');
    letGo();
    await refused;
    expect(await next).toBe('next');
    expect(await holder.use(async () => 'again')).toBe('again');
  });
});
