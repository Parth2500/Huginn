import type {
  CoreCrypto,
  CoreCryptoContext,
  CredentialRef,
  Database,
  ClientId,
  MlsTransport,
} from '@wireapp/core-crypto';

export type CryptoLibrary = typeof import('@wireapp/core-crypto');
type ConversationId = Awaited<ReturnType<CryptoLibrary['ConversationId']['create']>>;

/** One device of one person, as named inside MLS. */
export interface DeviceRef {
  userId: number;
  deviceId: number;
}

/** A change of a group's keys, for the server to accept or refuse. */
export interface Handshake {
  commit: Uint8Array;
  welcome: Uint8Array | null;
  groupInfo: Uint8Array;
}

export type Deliver = (made: Handshake) => Promise<boolean>;
export type Save = (from: DeviceRef, text: Uint8Array) => Promise<void>;

/** Errors the app acts on. They cross from the worker by name. */
export type MlsProblem =
  /** The server refused a commit: someone else's came first. Catch up, then try again. */
  | 'CommitRefused'
  /** The stored group info is broken, or is another group's. */
  | 'UnusableGroup'
  /** The keys the server handed out aren't those of the devices it named. Never send to them. */
  | 'WrongDevices';

export function problem(name: MlsProblem): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

const DOMAIN = 'huginn';
const SCRATCH = '00000000-0000-4000-8000-000000000000';
const same = (a: DeviceRef, b: DeviceRef) => a.userId === b.userId && a.deviceId === b.deviceId;
const sameSet = (a: DeviceRef[], b: DeviceRef[]) =>
  a.length === b.length && a.every((x) => b.some((y) => same(x, y)));

/** Thrown to roll a transaction back on purpose. */
class Undo extends Error {}

/**
 * This browser's MLS state, on Wire's core-crypto: the same protocol and rules as `MlsClient.kt` on
 * Android. Runs in `mls.worker.ts`. Every call is a transaction of its own, one at a time.
 */
export class MlsClient {
  private credential!: CredentialRef;
  /** True when the key store held nothing: this browser was never this device before. */
  fresh = false;
  /** Hands over the commit of the call that is running. Resolves to whether the server took it. */
  private deliver: Deliver | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly lib: CryptoLibrary,
    private readonly crypto: CoreCrypto,
    private readonly me: DeviceRef,
  ) {}

  /** `key` is 32 random bytes that never leave this browser. */
  static async open(lib: CryptoLibrary, path: string, key: Uint8Array, me: DeviceRef): Promise<MlsClient> {
    const database = await lib.Database.open(path, await lib.DatabaseKey.create(key));
    const crypto = await lib.CoreCrypto.new(database as Database);
    const client = new MlsClient(lib, crypto, me);
    await client.start();
    return client;
  }

  private async start() {
    const { lib } = this;
    const [saved] = await this.crypto.findCredentials({});
    this.fresh = !saved;
    const transport: MlsTransport = {
      sendCommitBundle: async (bundle) => {
        const refuse = (reason: string) => new lib.MlsTransportError.MessageRejected({ reason });
        if (!this.deliver) {
          throw refuse('nothing to send');
        }
        const taken = await this.deliver({
          commit: bundle.commit,
          welcome: bundle.welcome ? await bundle.welcome.serialize() : null,
          // The library gives group info with a 4-byte message header that it doesn't take back.
          groupInfo: bundle.groupInfo.payload.slice(4),
        });
        if (!taken) {
          throw refuse('refused');
        }
      },
      prepareForTransport: async () => {
        throw new Error('History sharing is off');
      },
    };
    await this.crypto.transaction(async (context) => {
      const id = await this.clientId(this.me);
      await context.mlsInit(id, transport);
      this.credential = (saved ??
        (await context.addCredential(
          await lib.Credential.basic(await lib.cipherSuiteDefault(), id),
        ))) as CredentialRef;
    });
  }

  /** One-time packages for the server. Others use them to add this device to a chat. */
  keyPackages(count: number): Promise<Uint8Array[]> {
    return this.transaction(async (context) => {
      const packages: Uint8Array[] = [];
      for (let i = 0; i < count; i++) {
        packages.push(await (await context.generateKeyPackage(this.credential)).serialize());
      }
      return packages;
    });
  }

  /**
   * Makes a group with these devices, or with this one alone. `deliver` creates the chat on the
   * server. Nothing leaves the browser if a package belongs to another device than the server says.
   */
  async create(group: string, packages: { device: DeviceRef; bytes: Uint8Array }[], deliver: Deliver): Promise<void> {
    await this.verify(packages);
    await this.commit(deliver, async (context) => {
      const id = await this.conversation(group);
      await context.createConversation(id, this.credential);
      if (packages.length === 0) {
        // Alone there is nobody to add, but the server still needs a first commit's group info.
        await context.updateKeyingMaterial(id);
      } else {
        await context.addClientsToConversation(id, await this.parsedPackages(packages));
      }
    });
  }

  /** Adds these devices to `group`. As in `create`, only if the packages are really theirs. */
  async add(group: string, packages: { device: DeviceRef; bytes: Uint8Array }[], deliver: Deliver): Promise<void> {
    await this.verify(packages);
    await this.commit(deliver, async (context) => {
      await context.addClientsToConversation(await this.conversation(group), await this.parsedPackages(packages));
    });
  }

  /** Takes these devices out of `group`: they can't read what comes after. */
  remove(group: string, devices: DeviceRef[], deliver: Deliver): Promise<void> {
    return this.commit(deliver, async (context) => {
      const ids = await Promise.all(devices.map((device) => this.clientId(device)));
      await context.removeClientsFromConversation(await this.conversation(group), ids);
    });
  }

  /** Forgets `group`. Does nothing if this device isn't in it. */
  wipe(group: string): Promise<void> {
    return this.transaction(async (context) => {
      const id = await this.conversation(group);
      if (await context.conversationExists(id)) {
        await context.wipeConversation(id);
      }
    });
  }

  /** Joins `group` with its welcome. False if it can't be used, or is for another group. */
  async join(group: string, welcome: Uint8Array): Promise<boolean> {
    const invitation = await this.parsed(() => this.lib.Welcome.create(welcome));
    if (!invitation) {
      return false;
    }
    return this.readable(async (context) => {
      if ((await groupIdOf(await context.processWelcomeMessage(invitation))) !== group) {
        throw new Undo();
      }
    });
  }

  /** Joins, or joins again, without being invited: after falling too far behind. */
  async rejoin(group: string, groupInfo: Uint8Array, deliver: Deliver): Promise<void> {
    // Another member made the group info, so look at it before the server hears of a commit to it.
    const names = new TextDecoder('latin1').decode(groupInfo).includes(group);
    const info = names && (await this.parsed(() => this.lib.GroupInfo.create(groupInfo)));
    if (!info) {
      throw problem('UnusableGroup');
    }
    let unusable = false;
    try {
      await this.commit(deliver, async (context) => {
        const id = await this.conversation(group);
        if (await context.conversationExists(id)) {
          await context.wipeConversation(id);
        }
        let joined: string;
        try {
          joined = await groupIdOf(await context.joinByExternalCommit(info, this.credential));
        } catch (error) {
          unusable = this.mlsTag(error) !== null && this.mlsTag(error) !== 'MessageRejected';
          throw error;
        }
        if (joined !== group) {
          unusable = true;
          throw new Undo();
        }
      });
    } catch (error) {
      throw unusable ? problem('UnusableGroup') : error;
    }
  }

  /** The epoch of a group, or null when this device isn't in it. */
  epoch(group: string): Promise<number | null> {
    return this.transaction(async (context) => {
      const id = await this.conversation(group);
      return (await context.conversationExists(id)) ? Number(await context.conversationEpoch(id)) : null;
    });
  }

  members(group: string): Promise<DeviceRef[]> {
    return this.transaction(async (context) => this.membersOf(context, await this.conversation(group)));
  }

  encrypt(group: string, text: Uint8Array): Promise<{ ciphertext: Uint8Array; epoch: number }> {
    return this.transaction(async (context) => {
      const id = await this.conversation(group);
      const ciphertext = await context.encryptMessage(id, text);
      return { ciphertext, epoch: Number(await context.conversationEpoch(id)) };
    });
  }

  /**
   * Decrypts a message and gives it to `save` with the device that really sent it. It can be
   * decrypted only once, so `save` runs before MLS moves on: if it fails, its error comes out and
   * this can be repeated. False if this device can't read the message.
   */
  decrypt(group: string, ciphertext: Uint8Array, save: Save): Promise<boolean> {
    return this.readable(async (context) => {
      const message = await context.decryptMessage(await this.conversation(group), ciphertext);
      if (message.tag !== 'ApplicationMessage') {
        throw new Undo();
      }
      const from = await this.refOf(message.inner.senderClientId as ClientId);
      await save(from, message.inner.plaintext);
    });
  }

  /** Applies someone else's commit. False if this device can't follow it, or is taken out by it. */
  apply(group: string, commit: Uint8Array): Promise<boolean> {
    return this.readable(async (context) => {
      const message = await context.decryptMessage(await this.conversation(group), commit);
      if (message.tag !== 'Commit' || !message.inner.isActive) {
        throw new Undo();
      }
    });
  }

  // ---- The library ---------------------------------------------------------------------------

  /** It wants a UUID for the person, so the number fills its last 12 digits (as on Android). */
  private async clientId({ userId, deviceId }: DeviceRef) {
    const uuid = `00000000-0000-4000-8000-${userId.toString(16).padStart(12, '0')}`;
    return this.lib.ClientId.create(
      await this.lib.Uuid.create(uuid),
      await this.lib.DeviceId.create(BigInt(deviceId)),
      DOMAIN,
    );
  }

  private async refOf(id: ClientId): Promise<DeviceRef> {
    const parts = await id.deserialize();
    return {
      userId: parseInt((await parts.userId.asyncToString()).slice(-12), 16),
      deviceId: Number(await parts.deviceId.toU64()),
    };
  }

  private async membersOf(context: CoreCryptoContext, id: ConversationId): Promise<DeviceRef[]> {
    const members: DeviceRef[] = [];
    for (const client of await context.getClientIds(id)) {
      members.push(await this.refOf(client as ClientId));
    }
    return members;
  }

  private conversation(group: string) {
    return this.lib.ConversationId.create(new TextEncoder().encode(group));
  }

  private parsedPackages(packages: { bytes: Uint8Array }[]) {
    return Promise.all(packages.map((p) => this.lib.KeyPackage.create(p.bytes)));
  }

  /** Null for bytes that aren't what they should be. */
  private async parsed<T>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (error) {
      if (this.lib.CoreCryptoError.instanceOf(error)) {
        return null;
      }
      throw error;
    }
  }

  /** Which MLS error this is; null when it's something else, like a full disk. */
  private mlsTag(error: unknown): string | null {
    return this.lib.CoreCryptoError.Mls.instanceOf(error) ? error.inner.mlsError.tag : null;
  }

  /** False when MLS itself says no. Anything else is thrown: it may pass. */
  private async readable(block: (context: CoreCryptoContext) => Promise<void>): Promise<boolean> {
    let refused = false;
    try {
      await this.transaction(async (context) => {
        try {
          await block(context);
        } catch (error) {
          refused = error instanceof Undo || this.mlsTag(error) !== null;
          throw error;
        }
      });
      return true;
    } catch (error) {
      if (!refused) {
        throw error;
      }
      return false;
    }
  }

  /**
   * The library can't read who a package belongs to. So this adds them all to a group that is never
   * sent anywhere, looks who is in it, and undoes everything.
   */
  private async verify(packages: { device: DeviceRef; bytes: Uint8Array }[]) {
    if (packages.length === 0) {
      return;
    }
    const parsed = await this.parsed(() => this.parsedPackages(packages));
    if (!parsed) {
      throw problem('WrongDevices');
    }
    let right = false;
    await this.exclusive(async () => {
      this.deliver = async () => true;
      try {
        await this.crypto.transaction(async (context) => {
          const id = await this.conversation(SCRATCH);
          await context.createConversation(id, this.credential);
          // All at once, as they will be added: one by one is far slower in a big group.
          await context.addClientsToConversation(id, parsed);
          right = sameSet(await this.membersOf(context, id), [this.me, ...packages.map((p) => p.device)]);
          throw new Undo();
        });
      } catch (error) {
        // An MLS error is a package that can't be added; anything else may pass.
        if (!(error instanceof Undo) && this.mlsTag(error) === null) {
          throw error;
        }
      } finally {
        this.deliver = null;
      }
    });
    if (!right) {
      throw problem('WrongDevices');
    }
  }

  /** An error of `send` comes out as it was, instead of wrapped by the library. */
  private commit(send: Deliver, block: (context: CoreCryptoContext) => Promise<void>): Promise<void> {
    return this.exclusive(async () => {
      let refused = false;
      let failure: unknown;
      this.deliver = async (handshake) => {
        try {
          const taken = await send(handshake);
          refused = !taken;
          return taken;
        } catch (error) {
          failure = error;
          throw error;
        }
      };
      try {
        await this.crypto.transaction(block);
      } catch (error) {
        throw refused ? problem('CommitRefused') : (failure ?? error);
      } finally {
        this.deliver = null;
      }
    });
  }

  private transaction<T>(block: (context: CoreCryptoContext) => Promise<T>): Promise<T> {
    return this.exclusive(() => this.crypto.transaction(block));
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

async function groupIdOf(id: { copyBytes(): Promise<Uint8Array> }) {
  return new TextDecoder().decode(await id.copyBytes());
}
