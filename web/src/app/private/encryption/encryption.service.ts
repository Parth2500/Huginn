import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { Chat, ChatMessage, Update } from 'src/app/models/chat.interface';
import { CustomSocketService } from '../services/custom-socket.service';
import { ChatsStore } from '../state/chats.store';
import { LocalDb, OutboxEntry, Plain, SealedKeys } from '../state/local-db';
import { MessagesStore } from '../state/messages.store';
import { KeyHolder, Keys } from './key-holder';
import type { DeviceRef, Handshake } from './mls-client';

const FEW_PACKAGES = 20;
const PACKAGES = 50;
const TRIES = 3;
/** Many may join a big group by themselves at the same time, and only one gets in at once. */
const JOIN_TRIES = 8;
const JOIN_WAIT_MS = 150;
/** Devices let into a group with one commit, which grows with their number. The server caps it. */
const ADD_AT_ONCE = 200;
/** As the server cuts them in plain chats. */
const EXCERPT_LENGTH = 140;
const SECRET = 32;
/** How long to let another tab decrypt an update before asking it for the keys. */
const OTHER_TAB_MS = 1000;
/** An update that keeps failing this long, this often, is passed over so that the rest goes on. */
const STUCK_MS = 60_000;
const STUCK_TRIES = 5;

/** Why a message can't be sent, in words to show. Trying again by itself won't help. */
export class CantSend extends Error {}

/** The chat has moved on from what this browser knows: catch up, then encrypt again. */
export class Behind extends Error {}

/** The server said no, as opposed to not answering. */
class Refused extends Error {}

/** The same request may work after a while, so nothing may be given up for it. */
class TooFast extends Refused {}

const saidNo = (error: unknown) => error instanceof Refused && !(error instanceof TooFast);

/** What is inside an encrypted message; the same as on Android (`Encryption.kt`). */
interface Content {
  v: 1;
  text: string;
  replyTo?: { id: number; excerpt?: string | null } | null;
  editOf?: number | null;
}

interface Group {
  chatId: number;
  groupId: string;
  epoch: number;
}

interface Registered {
  id: number;
  /** How many key packages the server still has of this device. */
  keyPackages: number;
}

export interface Sealed {
  ciphertext: string;
  epoch: number;
  /** In a group: the version of its list of people that this was encrypted for. */
  members?: number;
}

/**
 * Encrypted chats for the sync engine (architecture.md §7): keeps this browser in the MLS group of
 * each one, and turns text into ciphertext and back. `ChatService` calls it one thing at a time, in
 * the order of the updates.
 *
 * Trouble with the network or the disk is thrown, so the same update is tried again. What MLS says
 * can't be read stays unreadable, and the updates go on.
 */
@Injectable({ providedIn: 'root' })
export class Encryption {
  private readonly db = inject(LocalDb);
  private readonly http = inject(HttpClient);
  private readonly socket = inject(CustomSocketService);
  private readonly holder = inject(KeyHolder);
  private readonly chats = inject(ChatsStore);
  private readonly messages = inject(MessagesStore);

  /** Whether the server wants new chats encrypted, so a chat that isn't should say so. */
  readonly encryptNew = signal(false);

  private meId = 0;
  private device: Registered | null = null;
  /** By chat: the version of a group's people that its keys were last brought in line with. */
  private readonly inLine = new Map<number, number>();
  /** The keys wouldn't open, time and again: until the page is loaded anew, go on without. */
  private broken = false;
  private openFailures = 0;
  private stuck: { seq: number; since: number; tries: number } | null = null;

  start(meId: number) {
    this.stop();
    this.meId = meId;
  }

  stop() {
    this.disconnected();
    this.encryptNew.set(false);
    this.broken = false;
    this.openFailures = 0;
    this.stuck = null;
    this.holder.close();
  }

  /** After signing out: the key stores can't be opened any more, so they needn't take up room. */
  async forget() {
    // Someone else who uses this browser may still need theirs.
    const others = await indexedDB.databases?.().catch(() => null);
    if (others?.every(({ name }) => !name?.startsWith('huginn-'))) {
      await this.holder.erase();
    }
  }

  /**
   * Makes this browser a device others can encrypt for, before there is a connection: the page an
   * invite link opens has none. False if it can't keep keys.
   */
  async introduce(meId: number): Promise<boolean> {
    if (this.meId !== meId) {
      this.db.open(meId);
      this.start(meId);
    }
    if (!(await this.usable())) {
      return false;
    }
    await this.holder.use(() => this.ready());
    return true;
  }

  /** A new connection may be a new sign-in, so the device is registered again when next needed. */
  disconnected() {
    this.device = null;
    this.inLine.clear();
  }

  /** Whether this browser can keep keys. Without them it can't read or write in encrypted chats. */
  private async usable(): Promise<boolean> {
    return this.holder.supported && !this.broken && (await this.db.available());
  }

  // ---- Updates -------------------------------------------------------------------------------

  /** What an update needs before it's applied: joining a group, changing keys, decrypting. */
  async prepare(update: Update): Promise<void> {
    if (!needsKeys(update)) {
      return;
    }
    if (!(await this.usable())) {
      if (await this.db.available()) {
        await this.db.noteSkippedSeq(update.seq);
      }
      return;
    }
    try {
      if (await this.decryptedElsewhere(update.seq)) {
        return;
      }
      await this.holder.use(async () => {
        if ((await this.db.getDecryptedSeq()) >= update.seq) {
          return;
        }
        await this.work(update);
        await this.db.setDecryptedSeq(update.seq);
      });
      this.stuck = null;
    } catch (error) {
      if (this.givesUpOn(update.seq)) {
        console.error('Passed over an update that keeps failing', update.seq, error);
        await this.db.noteSkippedSeq(update.seq);
        return;
      }
      throw error;
    }
  }

  /** Every tab hears every update, but each message can be decrypted only once per browser. */
  private async decryptedElsewhere(seq: number): Promise<boolean> {
    const until = Date.now() + OTHER_TAB_MS;
    for (;;) {
      if ((await this.db.getDecryptedSeq()) >= seq) {
        return true;
      }
      if (Date.now() >= until || !(await this.holder.elsewhere())) {
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  private givesUpOn(seq: number): boolean {
    if (this.stuck?.seq !== seq) {
      this.stuck = { seq, since: Date.now(), tries: 0 };
    }
    this.stuck.tries++;
    return this.broken || (this.stuck.tries >= STUCK_TRIES && Date.now() - this.stuck.since >= STUCK_MS);
  }

  private async work(update: Update) {
    switch (update.type) {
      case 'mls.welcome': {
        await this.ready();
        if (update.data.deviceIds.includes(this.device!.id)) {
          await this.joinWaiting();
        }
        return;
      }
      case 'mls.commit': {
        const { chatId, epoch, deviceId, commit } = update.data;
        await this.follow(chatId, epoch, deviceId, commit);
        return;
      }
      case 'chat.new': {
        // You're out of this group. If you come back, its new keys come with a welcome.
        const { mls } = update.data.chat;
        await (await this.ready()).wipe(mls!.groupId);
        return;
      }
      case 'message.new':
      case 'message.edited':
        await this.read(update.data.message, update.type === 'message.edited');
    }
  }

  /** Where to start the updates over, if some went by undecrypted and the keys may open now. */
  async recoverFrom(): Promise<number | null> {
    return (await this.usable()) ? this.db.getSkippedSeq() : null;
  }

  /** The device starts from the server's state at `seq`: nothing before it is coming any more. */
  async startedAt(seq: number) {
    if (await this.db.available()) {
      await this.db.setDecryptedSeq(seq);
      await this.db.forgetSkippedSeq();
    }
  }

  /**
   * After each connect: makes this device known, and joins the groups it isn't in or lost track of.
   * `catchUp` applies the updates that are out, which may be all that is missing.
   */
  async settle(catchUp: () => Promise<void>): Promise<void> {
    if (!(await this.usable())) {
      return;
    }
    const { groups } = await this.ask<{ groups: Group[] }>('mls.groups');
    if (groups.length === 0 && !this.encryptNew()) {
      return;
    }
    await this.holder.use(async () => {
      const known = await this.db.getKeys();
      if (groups.length === 0 && known?.deviceId) {
        // Usual while nothing is encrypted yet: no need to load the library for it.
        this.device ??= await this.register(await this.secrets());
        if (this.device.keyPackages >= FEW_PACKAGES && this.device.id === known.deviceId) {
          return;
        }
      }
      const keys = await this.ready();
      await this.joinWaiting();
      const epochs = async () => {
        const behind: Group[] = [];
        for (const group of groups) {
          if ((await keys.epoch(group.groupId)) !== group.epoch) {
            behind.push(group);
          }
        }
        return behind;
      };
      if ((await epochs()).length === 0) {
        return;
      }
      // What it misses may just be on its way: joining again would make those messages unreadable.
      await catchUp();
      for (const { chatId, groupId, epoch } of await epochs()) {
        const mine = await keys.epoch(groupId);
        // Ahead is fine if a commit came since, but not if the server went back to a backup.
        if (mine === null || mine < epoch || ((await this.info(chatId))?.epoch ?? mine) < mine) {
          await this.rejoin(chatId);
        }
      }
    });
  }

  /** Someone's commit, in its place among the messages. */
  private async follow(chatId: number, epoch: number, from: number, commit: string) {
    const keys = await this.ready();
    const group = await this.joined(chatId);
    if (!group) {
      return;
    }
    const mine = (await keys.epoch(group))!;
    if (mine > epoch) {
      return; // already applied, or one of this browser's own
    }
    // Its own commit can be missing if the page closed before it heard the answer.
    if (mine < epoch || from === this.device!.id || !(await keys.apply(group, fromBase64(commit)))) {
      await this.rejoin(chatId);
    }
  }

  private async read(message: ChatMessage, edit: boolean) {
    const ciphertext = message.ciphertext!;
    const hash = await hashOf(ciphertext);
    const known = (await this.db.getPlain([hash])).get(hash);
    if (known) {
      if (edit) {
        await this.db.putPlain(known, true); // your own: what it said before goes now
      }
      return;
    }
    const keys = await this.ready();
    const group = await this.joined(message.chatId);
    if (!group) {
      return;
    }
    await keys.decrypt(group, fromBase64(ciphertext), async (from, bytes) => {
      const content = parse(bytes);
      // The server names the sender and the place; the message itself has to agree.
      if (
        !content ||
        from.userId !== message.sender?.Id ||
        (content.editOf ?? null) !== (edit ? message.id : null)
      ) {
        return;
      }
      const quote = content.replyTo?.id === message.replyTo?.id ? content.replyTo : null;
      await this.db.putPlain(
        {
          hash,
          chatId: message.chatId,
          senderId: from.userId,
          messageId: message.id,
          clientMessageId: message.clientMessageId,
          text: content.text,
          excerpt: excerpt(quote?.excerpt),
        },
        edit, // what it said before must not come back
      );
    });
  }

  // ---- Showing what is known -----------------------------------------------------------------

  /**
   * Encrypted messages from the server, with the text this browser kept of them. Only the updates
   * decrypt, so one that is ahead of them shows what it said before, with `keepOld`.
   */
  async reveal(messages: ChatMessage[], options: { keepOld?: boolean; encrypted?: boolean } = {}): Promise<ChatMessage[]> {
    const { keepOld = true } = options;
    if (!messages.some((m) => m.ciphertext || m.text !== null)) {
      return messages;
    }
    const hashes = new Map<string, string>();
    let kept = new Map<string, Plain>();
    if (messages.some((m) => m.ciphertext) && globalThis.crypto?.subtle && (await this.db.available())) {
      await Promise.all(
        messages.map(async (m) => m.ciphertext && hashes.set(m.ciphertext, await hashOf(m.ciphertext))),
      );
      kept = await this.db.getPlain([...hashes.values()]);
    }
    const shown: ChatMessage[] = [];
    for (const message of messages) {
      const { ciphertext } = message;
      if (!ciphertext) {
        // Plain words in an encrypted chat are the server's, not the sender's.
        const encrypted = options.encrypted ?? !!this.chats.get(message.chatId)?.mls;
        shown.push(encrypted && message.text !== null ? unreadable({ ...message, ciphertext: '' }) : message);
        continue;
      }
      const plain = kept.get(hashes.get(ciphertext) ?? '');
      // The same ciphertext under another message, chat or name is a trick of the server's.
      const right =
        plain &&
        plain.chatId === message.chatId &&
        plain.senderId === message.sender?.Id &&
        (plain.messageId !== null
          ? plain.messageId === message.id
          : plain.clientMessageId === message.clientMessageId);
      if (!right) {
        const old = keepOld ? await this.old(message) : undefined;
        shown.push(
          old && old.text !== null
            ? { ...message, text: old.text, replyTo: old.replyTo, ciphertext: null }
            : unreadable(message),
        );
        continue;
      }
      if (plain.messageId === null) {
        await this.db.putPlain({ ...plain, messageId: message.id });
      }
      const quoted = message.replyTo && this.messages.history(message.chatId)?.messages.find((m) => m.id === message.replyTo!.id);
      shown.push({
        ...message,
        text: plain.text,
        ciphertext: null,
        replyTo: message.replyTo && { ...message.replyTo, excerpt: quoted?.deleted ? null : plain.excerpt },
      });
    }
    return shown;
  }

  /** Chats from the server with their last message readable. Once encrypted, they stay encrypted. */
  async revealChats(chats: Chat[]): Promise<Chat[]> {
    return Promise.all(
      chats.map(async (chat) => {
        const mls = chat.mls ?? this.chats.get(chat.id)?.mls ?? null;
        const last = chat.lastMessage;
        if (!mls || !last) {
          return mls ? { ...chat, mls } : chat;
        }
        const [lastMessage] = await this.reveal([last], { encrypted: true });
        return { ...chat, mls, lastMessage };
      }),
    );
  }

  /** The update with its message or chat readable. */
  async revealUpdate(update: Update): Promise<Update> {
    switch (update.type) {
      case 'message.new':
      case 'message.edited': {
        // An edit that can't be read mustn't pass off the old text as the new one.
        const [message] = await this.reveal([update.data.message], { keepOld: update.type === 'message.new' });
        return { ...update, data: { message } };
      }
      case 'message.deleted':
        await this.db.deletePlain(update.data.message.id);
        return update;
      case 'chat.new': {
        this.inLine.delete(update.data.chat.id); // its people may have changed
        const [chat] = await this.revealChats([update.data.chat]);
        return { ...update, data: { chat } };
      }
      default:
        return update;
    }
  }

  private async old(message: ChatMessage): Promise<ChatMessage | undefined> {
    const last = this.chats.get(message.chatId)?.lastMessage;
    return (
      this.messages.history(message.chatId)?.messages.find((m) => m.id === message.id) ??
      (last?.id === message.id ? last : await this.db.getMessage(message.id))
    );
  }

  // ---- Sending -------------------------------------------------------------------------------

  /** A new message of yours, whose text is kept before it goes out: it can't be decrypted here. */
  async seal(chat: Chat, entry: OutboxEntry): Promise<Sealed> {
    const replyTo = entry.replyTo && { id: entry.replyTo.id, excerpt: excerpt(entry.replyTo.excerpt) };
    return this.sealContent(chat, { v: 1, text: entry.text, replyTo }, null, entry.clientMessageId);
  }

  /** A new text for a message of yours. */
  sealEdit(chat: Chat, message: ChatMessage, text: string): Promise<Sealed> {
    const replyTo = message.replyTo && { id: message.replyTo.id, excerpt: message.replyTo.excerpt };
    return this.sealContent(chat, { v: 1, text, replyTo, editOf: message.id }, message.id, message.clientMessageId);
  }

  private async sealContent(
    chat: Chat,
    content: Content,
    messageId: number | null,
    clientMessageId: string | null,
  ): Promise<Sealed> {
    await this.needUsable();
    return this.holder.use(async () => {
      chat = this.chats.get(chat.id) ?? chat; // as the updates left it
      const keys = await this.ready();
      const group = await this.joined(chat.id);
      if (!group) {
        throw new Error("This chat's keys aren't available");
      }
      const members = chat.kind === 'group' ? await this.bringInLine(chat, keys, group) : undefined;
      const people = new Set([this.meId, ...chat.members.map((m) => m.Id)]);
      if ((await keys.members(group)).some((device) => !people.has(device.userId))) {
        throw new CantSend("Someone who isn't in this chat could read this, so it wasn't sent.");
      }
      const sent = await keys.encrypt(group, new TextEncoder().encode(JSON.stringify(content)));
      const ciphertext = toBase64(sent.ciphertext);
      await this.db.putPlain({
        hash: await hashOf(ciphertext),
        chatId: chat.id,
        senderId: this.meId,
        messageId,
        clientMessageId,
        text: content.text,
        excerpt: content.replyTo?.excerpt ?? null,
      });
      return { ciphertext, epoch: sent.epoch, ...(members !== undefined && { members }) };
    });
  }

  /**
   * Starts an encrypted chat with someone, or with yourself. Resolves to the chat, which may be one
   * that existed already; null only when they have no device with keys, so the chat must be plain.
   */
  async create(userId: number): Promise<Chat | null> {
    if (!this.holder.supported || !(await this.db.available())) {
      return null; // it never had keys, so the server lets it start a plain chat, which says so
    }
    await this.needUsable();
    return this.holder.use(async () => {
      const keys = await this.ready();
      const devices = userId === this.meId ? [] : await this.claim([userId]);
      if (userId !== this.meId && devices.length === 0) {
        return null;
      }
      const packages = usablePackages(devices);
      // Never a reason for a plain chat: anyone could use up someone's packages.
      if (userId !== this.meId && packages.length === 0) {
        throw new CantSend("Can't start an encrypted chat with them right now. Try again later.");
      }
      const groupId = crypto.randomUUID();
      let chat: Chat | null = null;
      try {
        await keys.create(groupId, packages, async (made) => {
          const reply = await this.insist<{ chat: Chat; created: boolean }>('mls.create', {
            toUserId: userId,
            groupId,
            deviceIds: packages.map((p) => p.device.deviceId),
            ...(made.welcome && { welcome: toBase64(made.welcome) }),
            groupInfo: toBase64(made.groupInfo),
          });
          chat = reply.chat;
          return reply.created;
        });
      } catch (error) {
        const { name } = error as Error;
        if (name === 'WrongDevices') {
          throw new CantSend("Couldn't confirm this person's keys, so nothing was sent.");
        }
        if (error instanceof Refused) {
          throw new CantSend(error.message);
        }
        // Otherwise the chat existed: this group is of no use, and is gone again.
        if (name !== 'CommitRefused') {
          throw error;
        }
      }
      return chat;
    });
  }

  /**
   * Creates an encrypted group. Null when someone in it has no device with keys, so that the group
   * must be plain.
   */
  async createGroup(input: { title: string; description?: string; memberIds: number[] }): Promise<Chat | null> {
    if (!this.holder.supported || !(await this.db.available())) {
      return null;
    }
    await this.needUsable();
    return this.holder.use(async () => {
      const keys = await this.ready();
      const devices = await this.claim([this.meId, ...input.memberIds]);
      if (!input.memberIds.every((id) => devices.some((device) => device.userId === id))) {
        return null;
      }
      // A device that has run out of packages joins by itself. Whoever writes first lets the rest in.
      const packages = usablePackages(devices).slice(0, ADD_AT_ONCE);
      const groupId = crypto.randomUUID();
      let chat: Chat | null = null;
      try {
        await keys.create(groupId, packages, async (made) => {
          const reply = await this.insist<{ chat: Chat }>('mls.createGroup', {
            ...input,
            groupId,
            deviceIds: packages.map((p) => p.device.deviceId),
            ...(made.welcome && { welcome: toBase64(made.welcome) }),
            groupInfo: toBase64(made.groupInfo),
          });
          chat = reply.chat;
          return true;
        });
      } catch (error) {
        if ((error as Error).name === 'WrongDevices') {
          throw new CantSend("Couldn't confirm these people's keys, so no group was made.");
        }
        throw error instanceof Refused ? new CantSend(error.message) : error;
      }
      return chat;
    });
  }

  /** The server says that a group's keys or people aren't what this browser thinks. */
  outOfLine(chatId: number) {
    this.inLine.delete(chatId);
  }

  /**
   * Whoever writes in a group first lets in the devices of people who joined, and takes out those
   * of people who left or signed out. Returns the version of the list of people this was done for.
   */
  private async bringInLine(chat: Chat, keys: Keys, group: string): Promise<number> {
    const known = this.inLine.get(chat.id);
    if (known !== undefined) {
      return known;
    }
    const now = await this.ask<{ version: number; memberIds: number[]; devices: DeviceRef[] }>('mls.members', {
      chatId: chat.id,
    });
    // Only for the people you can see in the group.
    const people = new Set(chat.members.map((m) => m.Id));
    if (now.memberIds.length !== people.size || !now.memberIds.every((id) => people.has(id))) {
      throw new Behind("The group's people changed");
    }
    const inside = await keys.members(group);
    const signedIn = new Set([this.device!.id, ...now.devices.map((device) => device.deviceId)]);
    // Also devices of people who stay, once they have signed out.
    const gone = inside.filter((device) => !people.has(device.userId) || !signedIn.has(device.deviceId));
    const missing = now.devices.filter(
      (device) => people.has(device.userId) && !inside.some((other) => other.deviceId === device.deviceId),
    );
    const change = async (work: (deliver: (made: Handshake) => Promise<boolean>) => Promise<void>, deviceIds: number[]) => {
      const epoch = await keys.epoch(group);
      const requestId = crypto.randomUUID();
      try {
        await work(async (made) => {
          const { accepted } = await this.insist<{ accepted: boolean }>('mls.commit', {
            chatId: chat.id,
            epoch,
            requestId,
            commit: toBase64(made.commit),
            groupInfo: toBase64(made.groupInfo),
            ...(made.welcome && { welcome: toBase64(made.welcome), deviceIds }),
          });
          return accepted;
        });
      } catch (error) {
        throw (error as Error).name === 'CommitRefused' ? new Behind('The keys changed') : error;
      }
    };
    if (gone.length > 0) {
      await change((deliver) => keys.remove(group, gone, deliver), []);
    }
    const all = await this.packagesOf(missing);
    for (let i = 0; i < all.length; i += ADD_AT_ONCE) {
      const packages = all.slice(i, i + ADD_AT_ONCE);
      const ids = packages.map((p) => p.device.deviceId);
      try {
        await change((deliver) => keys.add(group, packages, deliver), ids);
      } catch (error) {
        // A group with more devices than the server takes goes on without the newest.
        if ((error as Error).name !== 'WrongDevices' && !saidNo(error)) {
          throw error;
        }
        console.error('Left out devices', ids, error);
      }
    }
    this.inLine.set(chat.id, now.version);
    return now.version;
  }

  /** Packages of those devices that have any left. The others join by themselves. */
  private async packagesOf(devices: DeviceRef[]) {
    if (devices.length === 0) {
      return [];
    }
    try {
      const claimed = await this.claim([...new Set(devices.map((device) => device.userId))]);
      return usablePackages(claimed.filter((c) => devices.some((device) => device.deviceId === c.deviceId)));
    } catch (error) {
      if (error instanceof CantSend) {
        return []; // asked too often: no reason to keep the others waiting
      }
      throw error;
    }
  }

  private async needUsable() {
    if (!(await this.usable())) {
      throw new CantSend("This browser can't open its encryption keys. Reload the page, or write from another device.");
    }
  }

  // ---- Groups --------------------------------------------------------------------------------

  /** Joins every group this device was added to while it wasn't looking. */
  private async joinWaiting() {
    const keys = await this.ready();
    const { welcomes } = await this.ask<{ welcomes: { chatId: number; welcome: string }[] }>('mls.welcomes');
    for (const { chatId, welcome } of welcomes) {
      const group = await this.groupOf(chatId);
      if (!group) {
        continue;
      }
      if ((await keys.epoch(group)) === null && !(await keys.join(group, fromBase64(welcome)))) {
        await this.rejoin(chatId);
      }
      // If this gets lost, the welcome comes again and is known by then.
      await this.socket.request('mls.joined', { chatId });
    }
  }

  /** The group of a chat once this device is in it. Null if it may not be, or can't. */
  private async joined(chatId: number): Promise<string | null> {
    const keys = await this.ready();
    const group = await this.groupOf(chatId);
    if (!group) {
      return null;
    }
    if ((await keys.epoch(group)) === null) {
      await this.joinWaiting();
    }
    if ((await keys.epoch(group)) === null) {
      await this.rejoin(chatId);
    }
    return (await keys.epoch(group)) === null ? null : group;
  }

  /** Joins without being invited. Messages from before then stay unreadable. */
  private async rejoin(chatId: number) {
    const keys = await this.ready();
    for (let i = 0; i < JOIN_TRIES; i++) {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * i * JOIN_WAIT_MS));
      const now = await this.info(chatId);
      if (!now) {
        return;
      }
      const requestId = crypto.randomUUID();
      try {
        await keys.rejoin(now.groupId, fromBase64(now.groupInfo), async (made: Handshake) => {
          const { accepted } = await this.insist<{ accepted: boolean }>('mls.commit', {
            chatId,
            epoch: now.epoch,
            requestId,
            commit: toBase64(made.commit),
            groupInfo: toBase64(made.groupInfo),
          });
          return accepted;
        });
        return;
      } catch (error) {
        if (saidNo(error) || (error as Error).name === 'UnusableGroup') {
          return;
        }
        if ((error as Error).name !== 'CommitRefused') {
          throw error;
        }
        // Someone else's commit came first: again, from the new state.
      }
    }
    throw new Error("Couldn't join the chat's group");
  }

  private async info(chatId: number): Promise<{ groupId: string; epoch: number; groupInfo: string } | null> {
    try {
      return await this.ask('mls.group', { chatId });
    } catch (error) {
      if (saidNo(error)) {
        return null;
      }
      throw error;
    }
  }

  private async groupOf(chatId: number): Promise<string | null> {
    return this.chats.get(chatId)?.mls?.groupId ?? (await this.info(chatId))?.groupId ?? null;
  }

  // ---- This device ---------------------------------------------------------------------------

  /** Registers this device if this connection hasn't yet, and keeps its key packages stocked. */
  private async ready(): Promise<Keys> {
    const secrets = await this.secrets();
    this.device ??= await this.register(secrets);
    const { device } = this;
    const keys = await this.open(secrets, { userId: this.meId, deviceId: device.id });
    if (keys.fresh && secrets.deviceId === device.id) {
      // The browser threw the key store away, but not this. Others still see the old device's keys,
      // so carry on as a new one.
      await this.newSecrets();
      this.device = null;
      return this.ready();
    }
    if (secrets.deviceId !== device.id) {
      await this.db.setKeys({ ...(await this.db.getKeys())!, deviceId: device.id });
    }
    keys.fresh = false; // from here on it holds this device's keys
    if (device.keyPackages < FEW_PACKAGES) {
      const packages = (await keys.keyPackages(PACKAGES)).map(toBase64);
      await this.reach(this.http.post('api/encryption/key-packages', { packages }));
      device.keyPackages += PACKAGES;
    }
    return keys;
  }

  private async open(secrets: { key: Uint8Array }, me: DeviceRef): Promise<Keys> {
    try {
      const keys = await this.holder.open({ path: `u${me.userId}/${me.deviceId}.db`, key: secrets.key, me });
      this.openFailures = 0;
      return keys;
    } catch (error) {
      this.broken = ++this.openFailures >= TRIES;
      throw error;
    }
  }

  private register({ secret }: { secret: Uint8Array }): Promise<Registered> {
    const text = toBase64(secret).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    return this.reach(this.http.put<Registered>('api/encryption/device', { secret: text }));
  }

  private async claim(userIds: number[]) {
    const { devices } = await this.reach(
      this.http.post<{ devices: (DeviceRef & { keyPackage: string | null })[] }>('api/encryption/key-packages/claim', {
        userIds,
      }),
    );
    return devices.filter((device) => userIds.includes(device.userId));
  }

  /** What the server knows this browser by, and the key of its key store. Made on first use. */
  private async secrets(): Promise<{ secret: Uint8Array; key: Uint8Array; deviceId: number | null }> {
    const { wrapper, iv, sealed, deviceId } = (await this.db.getKeys()) ?? (await this.newSecrets());
    const bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrapper, sealed));
    return { secret: bytes.slice(0, SECRET), key: bytes.slice(SECRET), deviceId };
  }

  private async newSecrets(): Promise<SealedKeys> {
    // The browser keeps this key and never shows it, so a copy of the database alone opens nothing.
    const wrapper = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = crypto.getRandomValues(new Uint8Array(2 * SECRET));
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapper, bytes);
    const keys = { wrapper, iv, sealed, deviceId: null };
    await this.db.setKeys(keys);
    // Ask once that the browser doesn't clear this when space runs low. It may say no.
    void navigator.storage?.persist?.().catch(() => undefined);
    return keys;
  }

  // ---- Requests ------------------------------------------------------------------------------

  private async ask<T extends object>(event: string, data: object = {}): Promise<T> {
    const reply = await this.socket.request<T>(event, data);
    if (reply.ok) {
      return reply;
    }
    // Not reached, or the server stumbled: asking again may work.
    if (reply.error === 'offline' || reply.code === 'failed') {
      throw new Error(reply.error);
    }
    throw reply.retryAfter ? new TooFast(reply.error) : new Refused(reply.error);
  }

  /** Without an answer it may still have happened, so the very same request goes out again. */
  private async insist<T extends object>(event: string, data: object): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await this.ask<T>(event, data);
      } catch (error) {
        if (error instanceof Refused || i === TRIES) {
          throw error;
        }
      }
    }
  }

  private async reach<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 429) {
        throw new CantSend('Too many new chats for now. Try again later.');
      }
      throw error;
    }
  }
}

/** Updates that change keys or can be decrypted once. */
function needsKeys(update: Update): boolean {
  switch (update.type) {
    case 'mls.welcome':
    case 'mls.commit':
      return true;
    case 'chat.new':
      return !!update.data.chat.mls && ['left', 'removed'].includes(update.data.chat.me.status);
    case 'message.new':
    case 'message.edited':
      return !!update.data.message.ciphertext;
    default:
      return false;
  }
}

function usablePackages(devices: (DeviceRef & { keyPackage: string | null })[]) {
  return devices.flatMap(({ userId, deviceId, keyPackage }) =>
    keyPackage ? [{ device: { userId, deviceId }, bytes: fromBase64(keyPackage) }] : [],
  );
}

/** Whatever words the server put with it aren't the sender's. */
function unreadable(message: ChatMessage): ChatMessage {
  return {
    ...message,
    text: null,
    replyTo: message.replyTo && { ...message.replyTo, excerpt: null },
  };
}

function parse(bytes: Uint8Array): Content | null {
  try {
    const content = JSON.parse(new TextDecoder().decode(bytes)) as Content;
    return content?.v === 1 && typeof content.text === 'string' ? content : null;
  } catch {
    return null;
  }
}

const excerpt = (text: unknown) => (typeof text === 'string' ? text.slice(0, EXCERPT_LENGTH) : null);

async function hashOf(ciphertext: string): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ciphertext))));
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
