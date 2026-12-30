import { appLink } from './app-link';

describe('appLink', () => {
  afterEach(() => vi.restoreAllMocks());
  const on = (agent: string) =>
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);

  it('hands the whole link to the app on Android', () => {
    on(
      'Mozilla/5.0 (Linux; Android 16; K) Chrome/140.0.0.0 Mobile Safari/537.36',
    );
    const link = new URL(appLink('/join/a-B_9')!);
    expect(link.protocol).toBe('io.github.parth2500.huginn:');
    expect(link.searchParams.get('link')).toBe(`${location.origin}/join/a-B_9`);
  });

  it('offers nothing elsewhere', () => {
    on('Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Safari/537.36');
    expect(appLink('/join/a-B_9')).toBeNull();
  });
});
