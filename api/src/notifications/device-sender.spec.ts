import { generateKeyPairSync } from 'crypto';
import { decodeJwt } from 'jose';
import { FcmSender } from './device-sender';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const account = {
  project_id: 'demo',
  client_email: 'sender@demo.iam.gserviceaccount.com',
  private_key: privateKey,
};
const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('FcmSender', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    process.env.FIREBASE_SERVICE_ACCOUNT = Buffer.from(
      JSON.stringify(account),
    ).toString('base64');
  });
  afterEach(() => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    vi.unstubAllGlobals();
  });

  it('is off without a service account, or with one it cannot read', async () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    expect(new FcmSender().enabled).toBe(false);
    process.env.FIREBASE_SERVICE_ACCOUNT = 'not json';
    expect(new FcmSender().enabled).toBe(false);
    expect(await new FcmSender().send('t', {})).toBe('failed');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs in once and sends data-only, high-priority messages', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('oauth2')
          ? json({ access_token: 'abc', expires_in: 3600 })
          : json({ name: 'ok' }),
      ),
    );
    const sender = new FcmSender();
    expect(await sender.send('device-1', { chatId: '1' })).toBe('sent');
    expect(await sender.send('device-2', { chatId: '1' })).toBe('sent');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token');
    expect(decodeJwt(tokenInit.body.get('assertion'))).toMatchObject({
      iss: account.client_email,
      aud: tokenUrl,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    });
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe(
      'https://fcm.googleapis.com/v1/projects/demo/messages:send',
    );
    expect(init.headers.authorization).toBe('Bearer abc');
    expect(JSON.parse(init.body)).toEqual({
      message: {
        token: 'device-1',
        data: { chatId: '1' },
        android: { priority: 'HIGH', ttl: '86400s' },
      },
    });
  });

  it('reports a token FCM no longer knows as gone, and other refusals as failed', async () => {
    let status = 404;
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('oauth2')
          ? json({ access_token: 'abc', expires_in: 3600 })
          : json({}, status),
      ),
    );
    const sender = new FcmSender();
    expect(await sender.send('old', {})).toBe('gone');
    status = 500;
    expect(await sender.send('old', {})).toBe('failed');
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await sender.send('old', {})).toBe('failed');
  });
});
