import { startApp, TestApp } from './helpers';

/** The picture for someone with no photo of their own (DiceBear, drawn here). */
describe('generated avatars', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.close());

  const get = (path: string) => fetch(`${t.base}/api/avatars/${path}`);

  it('draws the same picture for the same person, without signing in', async () => {
    const [first, again, other] = await Promise.all(
      ['7.svg', '7.svg', '8.svg'].map(get),
    );
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toContain('image/svg+xml');
    expect(first.headers.get('cache-control')).toContain('max-age');
    const svg = await first.text();
    expect(svg).toContain('<svg');
    expect(svg).toMatch(/#(b6e3f4|c0aede|d1d4f9|ffd5dc|ffdfbf)/);
    expect(await again.text()).toBe(svg);
    expect(await other.text()).not.toBe(svg);
  });

  it('draws a landscape for a group, apart from the person with the same number', async () => {
    const [group, again, person] = await Promise.all(
      ['group/7.svg', 'group/7.svg', '7.svg'].map(get),
    );
    expect(group.status).toBe(200);
    expect(group.headers.get('content-type')).toContain('image/svg+xml');
    const svg = await group.text();
    expect(svg).toContain('<svg');
    expect(await again.text()).toBe(svg);
    expect(await person.text()).not.toBe(svg);
    expect((await get('group/abc.svg')).status).toBe(400);
  });

  it('refuses anything but a user id', async () => {
    expect((await get('abc.svg')).status).toBe(400);
  });
});
