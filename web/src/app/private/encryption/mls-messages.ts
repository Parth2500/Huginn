import type { DeviceRef, Handshake } from './mls-client';

/** What the page and `mls.worker.ts` say to each other. */

export interface OpenRequest {
  /** Where the library is served from; see `angular.json`. */
  library: string;
  path: string;
  key: Uint8Array;
  me: DeviceRef;
}

export type ToWorker =
  | { kind: 'open'; id: number; open: OpenRequest }
  | { kind: 'call'; id: number; method: string; args: unknown[] }
  /** The answer to an `ask`. */
  | { kind: 'answer'; ask: number; value?: unknown; error?: string };

export type FromWorker =
  | { kind: 'done'; id: number; value: unknown }
  | { kind: 'failed'; id: number; name: string; message: string }
  /** The call `id` needs the page: to send a handshake, or to keep a decrypted text. */
  | { kind: 'ask'; id: number; ask: number; deliver: Handshake }
  | { kind: 'ask'; id: number; ask: number; save: { from: DeviceRef; text: Uint8Array } }
  /** The library stopped for good. */
  | { kind: 'dead'; message: string };
