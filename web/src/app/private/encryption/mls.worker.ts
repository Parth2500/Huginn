/// <reference lib="webworker" />
import { CryptoLibrary, Handshake, MlsClient } from './mls-client';
import type { FromWorker, OpenRequest, ToWorker } from './mls-messages';

/**
 * Holds this browser's MLS keys, off the page's thread. Only one may run per browser, because the
 * key store can be open once: `KeyHolder` sees to that, and ends this worker to let another tab in.
 */
let client: MlsClient | undefined;
let asks = 0;
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

const post = (message: FromWorker) => postMessage(message);

/** The library uses it, and browsers got it only in 2025. */
const errors = Error as unknown as { isError?: (value: unknown) => boolean };
errors.isError ??= (value) => value instanceof Error;

async function open({ library, path, key, me }: OpenRequest) {
  const lib = (await import(/* @vite-ignore */ `${library}/corecrypto.js`)) as CryptoLibrary;
  await lib.initWasmModule({
    path: `${library}/core_crypto_ffi.wasm`,
    onFatal: async (error) => post({ kind: 'dead', message: String(error) }),
  });
  client = await MlsClient.open(lib, path, key, me);
  return { fresh: client.fresh };
}

function call(id: number, method: string, args: unknown[]): Promise<unknown> {
  if (!client) {
    throw new Error('The key store is not open');
  }
  const ask = (what: { deliver: Handshake } | { save: { from: never; text: Uint8Array } }) =>
    new Promise<unknown>((resolve, reject) => {
      waiting.set(++asks, { resolve, reject });
      post({ kind: 'ask', id, ask: asks, ...what } as FromWorker);
    });
  const deliver = async (made: Handshake) => (await ask({ deliver: made })) as boolean;
  const [group, second] = args as [string, never];
  switch (method) {
    case 'keyPackages':
      return client.keyPackages(args[0] as number);
    case 'create':
      return client.create(group, second, deliver);
    case 'add':
      return client.add(group, second, deliver);
    case 'remove':
      return client.remove(group, second, deliver);
    case 'wipe':
      return client.wipe(group);
    case 'join':
      return client.join(group, second);
    case 'rejoin':
      return client.rejoin(group, second, deliver);
    case 'epoch':
      return client.epoch(group);
    case 'members':
      return client.members(group);
    case 'encrypt':
      return client.encrypt(group, second);
    case 'decrypt':
      return client.decrypt(group, second, async (from, text) => {
        await ask({ save: { from: from as never, text } });
      });
    case 'apply':
      return client.apply(group, second);
    default:
      throw new Error(`Unknown call: ${method}`);
  }
}

addEventListener('message', async ({ data }: MessageEvent<ToWorker>) => {
  if (data.kind === 'answer') {
    const asked = waiting.get(data.ask);
    waiting.delete(data.ask);
    if (data.error !== undefined) {
      asked?.reject(new Error(data.error));
    } else {
      asked?.resolve(data.value);
    }
    return;
  }
  try {
    const value = data.kind === 'open' ? await open(data.open) : await call(data.id, data.method, data.args);
    post({ kind: 'done', id: data.id, value });
  } catch (error) {
    const { name, message, inner } = error as Error & { inner?: { msg?: string } };
    post({ kind: 'failed', id: data.id, name, message: [message, inner?.msg].filter(Boolean).join(': ') });
  }
});
