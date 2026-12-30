import { Injectable } from '@angular/core';
import type { Deliver, DeviceRef, Save } from './mls-client';
import type { FromWorker, OpenRequest, ToWorker } from './mls-messages';

/** The MLS client as the page sees it: every call goes to the worker. See `MlsClient`. */
export interface Keys {
  /** The key store was empty when it opened: this browser was never this device before. */
  fresh: boolean;
  keyPackages(count: number): Promise<Uint8Array[]>;
  create(group: string, packages: { device: DeviceRef; bytes: Uint8Array }[], deliver: Deliver): Promise<void>;
  add(group: string, packages: { device: DeviceRef; bytes: Uint8Array }[], deliver: Deliver): Promise<void>;
  remove(group: string, devices: DeviceRef[], deliver: Deliver): Promise<void>;
  wipe(group: string): Promise<void>;
  join(group: string, welcome: Uint8Array): Promise<boolean>;
  rejoin(group: string, groupInfo: Uint8Array, deliver: Deliver): Promise<void>;
  epoch(group: string): Promise<number | null>;
  members(group: string): Promise<DeviceRef[]>;
  encrypt(group: string, text: Uint8Array): Promise<{ ciphertext: Uint8Array; epoch: number }>;
  decrypt(group: string, ciphertext: Uint8Array, save: Save): Promise<boolean>;
  apply(group: string, commit: Uint8Array): Promise<boolean>;
}

/** Copied there from the package by `angular.json`; the version keeps an old copy from being used. */
const LIBRARY = '/core-crypto/12.0.0';
const LOCK = 'huginn-keys';
/** Where the library keeps its files, in the browser's private file system. */
const FOLDER = 'core-crypto-sahpool';

interface Running {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  callback?: Deliver | Save;
  /** What went wrong in the callback: it comes out instead of the library's word for it. */
  failure?: unknown;
}

/**
 * Opens this browser's key store for one tab at a time. A tab keeps it while no other tab asks,
 * because opening takes a few hundred milliseconds.
 */
@Injectable({ providedIn: 'root' })
export class KeyHolder {
  /** Whether this browser has what the key store needs. False on plain http, too. */
  readonly supported =
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined' &&
    typeof BroadcastChannel !== 'undefined' &&
    !!globalThis.navigator?.locks &&
    !!globalThis.navigator?.storage?.getDirectory &&
    !!globalThis.crypto?.subtle;

  private worker: Worker | undefined;
  private keys: Keys | undefined;
  private opened: string | undefined;
  private release: (() => void) | undefined;
  private acquiring: Promise<void> | undefined;
  private users = 0;
  /** Goes up when someone signs out, so that work which was still waiting isn't done for the next. */
  private session = 0;
  private calls = 0;
  private readonly running = new Map<number, Running>();
  private channel: BroadcastChannel | undefined;

  /** True while another tab has the key store open. */
  async elsewhere(): Promise<boolean> {
    return !this.release && !!(await navigator.locks.query()).held?.some((lock) => lock.name === LOCK);
  }

  /** Waits for the key store, and keeps it at least until `work` is done. */
  async use<T>(work: () => Promise<T>): Promise<T> {
    const { session } = this;
    this.users++;
    try {
      await this.acquire();
      if (session !== this.session) {
        throw new Error('Signed out');
      }
      return await work();
    } finally {
      this.users--;
      await this.yieldIfWanted();
    }
  }

  /** Opens this device's keys, inside `use`. The same ones stay open between uses. */
  async open(request: Omit<OpenRequest, 'library'>): Promise<Keys> {
    if (this.keys && this.opened === request.path) {
      return this.keys;
    }
    this.end();
    const worker = new Worker(new URL('./mls.worker', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => void this.onMessage(worker, data);
    worker.onerror = (event) => this.end(new Error(`The key store stopped: ${event.message}`));
    try {
      const { fresh } = (await this.send((id) => ({
        kind: 'open',
        id,
        open: { ...request, library: new URL(LIBRARY, document.baseURI).href },
      }))) as { fresh: boolean };
      this.keys = this.proxy(fresh);
      this.opened = request.path;
      return this.keys;
    } catch (error) {
      this.end();
      throw error;
    }
  }

  /** Ends the worker, which lets go of the key store. Whatever it was doing is undone. */
  end(why: Error = new Error('The key store was closed')) {
    this.worker?.terminate();
    this.worker = undefined;
    this.keys = undefined;
    this.opened = undefined;
    const running = [...this.running.values()];
    this.running.clear();
    running.forEach((call) => call.reject(why));
  }

  /** Signed out: lets go of everything. */
  close() {
    this.session++;
    this.end();
    this.release?.();
    this.release = undefined;
  }

  /** Deletes every key store in this browser, unless another tab is using them. */
  async erase() {
    if (!this.supported) {
      return;
    }
    await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      // The worker that just ended may hold on to its files for a moment.
      for (let i = 0; lock && i < 10; i++) {
        try {
          await (await navigator.storage.getDirectory()).removeEntry(FOLDER, { recursive: true });
          return;
        } catch (error) {
          if ((error as Error).name === 'NotFoundError') {
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
    });
  }

  /** One request at a time: a second one would wait for the first, which this tab keeps. */
  private acquire(): Promise<void> {
    if (this.release) {
      return Promise.resolve();
    }
    this.acquiring ??= this.request().finally(() => (this.acquiring = undefined));
    return this.acquiring;
  }

  private async request() {
    if (!this.channel) {
      this.channel = new BroadcastChannel(LOCK);
      this.channel.onmessage = () => void this.yieldIfWanted();
    }
    await new Promise<void>((held, failed) => {
      navigator.locks
        .request(LOCK, () => {
          return new Promise<void>((release) => {
            this.release = release;
            held();
          });
        })
        .catch(failed);
      // A tab that has it but isn't using it only gives it up when told.
      this.channel!.postMessage('wanted');
    });
  }

  private async yieldIfWanted() {
    if (!this.release || this.users > 0) {
      return;
    }
    const wanted = (await navigator.locks.query()).pending?.some((lock) => lock.name === LOCK);
    if (wanted && this.release && this.users === 0) {
      this.end();
      this.release();
      this.release = undefined;
    }
  }

  private proxy(fresh: boolean): Keys {
    const call = <T>(method: string, args: unknown[], callback?: Deliver | Save) =>
      this.send((id) => ({ kind: 'call', id, method, args }), callback) as Promise<T>;
    return {
      fresh,
      keyPackages: (count) => call('keyPackages', [count]),
      create: (group, packages, deliver) => call('create', [group, packages], deliver),
      add: (group, packages, deliver) => call('add', [group, packages], deliver),
      remove: (group, devices, deliver) => call('remove', [group, devices], deliver),
      wipe: (group) => call('wipe', [group]),
      join: (group, welcome) => call('join', [group, welcome]),
      rejoin: (group, info, deliver) => call('rejoin', [group, info], deliver),
      epoch: (group) => call('epoch', [group]),
      members: (group) => call('members', [group]),
      encrypt: (group, text) => call('encrypt', [group, text]),
      decrypt: (group, ciphertext, save) => call('decrypt', [group, ciphertext], save),
      apply: (group, commit) => call('apply', [group, commit]),
    };
  }

  private send(message: (id: number) => ToWorker, callback?: Deliver | Save): Promise<unknown> {
    const { worker } = this;
    if (!worker) {
      return Promise.reject(new Error('The key store is closed'));
    }
    const id = ++this.calls;
    return new Promise((resolve, reject) => {
      this.running.set(id, { resolve, reject, callback });
      worker.postMessage(message(id));
    });
  }

  private async onMessage(worker: Worker, message: FromWorker) {
    if (worker !== this.worker) {
      return;
    }
    if (message.kind === 'dead') {
      this.end(new Error(message.message));
      return;
    }
    const call = this.running.get(message.id);
    if (!call) {
      return;
    }
    if (message.kind === 'ask') {
      let answer: ToWorker;
      try {
        const value =
          'deliver' in message
            ? await (call.callback as Deliver)(message.deliver)
            : await (call.callback as Save)(message.save.from, message.save.text);
        answer = { kind: 'answer', ask: message.ask, value };
      } catch (error) {
        call.failure = error;
        answer = { kind: 'answer', ask: message.ask, error: String(error) };
      }
      worker.postMessage(answer);
      return;
    }
    this.running.delete(message.id);
    if (message.kind === 'done') {
      call.resolve(message.value);
    } else {
      const error = new Error(message.message);
      error.name = message.name;
      call.reject(call.failure ?? error);
    }
  }
}
