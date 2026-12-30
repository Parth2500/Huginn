import { Injectable } from '@angular/core';
import { Chat, ChatCursor, ChatMessage } from 'src/app/models/chat.interface';
import { requoted } from '../helpers/chat-display';

/** A send waiting for the server's acknowledgement. Survives reloads. */
export interface OutboxEntry {
  clientMessageId: string;
  /** Exactly one of these: a saved chat, or a person (the first message of a direct chat). */
  chatId?: number;
  toUserId?: number;
  text: string;
  createdAt: string;
  /** A reply: the message it quotes, and the quote to show while it's sending. */
  replyToMessageId?: number;
  replyTo?: { id: number; senderId: number | null; excerpt: string | null };
  /** The server refused it, and why: shown with Retry and Delete instead of sending again. */
  failed?: string;
}

/**
 * The text of an encrypted message. It can be decrypted only once and the server can't send it
 * again, so it's kept apart from the synced copy, under the `hash` of its ciphertext.
 */
export interface Plain {
  hash: string;
  chatId: number;
  /** Who MLS says wrote it. */
  senderId: number;
  /** Null for one of yours until the server has given it an id. */
  messageId: number | null;
  clientMessageId: string | null;
  text: string;
  excerpt: string | null;
}

/** What makes this browser one device in encrypted chats, sealed with a key that can't be read out. */
export interface SealedKeys {
  wrapper: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  sealed: ArrayBuffer;
  /** The device whose key store was opened with these; null until then. */
  deviceId: number | null;
}

const VERSION = 2;

/**
 * The device's copy of the signed-in person's chats (architecture.md §6): chats, recent messages
 * and how much of each chat's history it holds, the outbox, and the last applied update sequence
 * number, in one IndexedDB database per account.
 *
 * Every call degrades to a no-op when IndexedDB isn't available (private windows in some
 * browsers), so the app still works, just without the offline cache. The calls for encrypted chats
 * throw instead: a key or a text that wasn't kept can't be had again.
 */
@Injectable({ providedIn: 'root' })
export class LocalDb {
  private db: Promise<IDBDatabase | null> = Promise.resolve(null);
  private name: string | null = null;

  open(userId: number) {
    const name = `huginn-${userId}`;
    if (this.name === name) {
      return;
    }
    this.close();
    this.name = name;
    this.db = openDatabase(name);
  }

  close() {
    void this.db.then((db) => db?.close());
    this.db = Promise.resolve(null);
    this.name = null;
  }

  /** Deletes this account's local data (on sign-out). */
  async destroy(userId: number) {
    this.close();
    if (typeof indexedDB !== 'undefined') {
      await settle(indexedDB.deleteDatabase(`huginn-${userId}`));
    }
  }

  async getSeq(): Promise<number | null> {
    return (await this.get<{ value: number }>('kv', 'seq'))?.value ?? null;
  }

  setSeq(seq: number) {
    return this.put('kv', { key: 'seq', value: seq });
  }

  /** The newest message request already seen on this device, by message id. */
  async getRequestsSeen(): Promise<number> {
    return (await this.get<{ value: number }>('kv', 'requestsSeen'))?.value ?? 0;
  }

  setRequestsSeen(messageId: number) {
    return this.put('kv', { key: 'requestsSeen', value: messageId });
  }

  /** Where the list's next page starts, null when it's all here; undefined when this device never kept it. */
  async getChatsNext(): Promise<ChatCursor | null | undefined> {
    return (await this.get<{ value: ChatCursor | null }>('kv', 'chatsNext'))?.value;
  }

  setChatsNext(next: ChatCursor | null) {
    return this.put('kv', { key: 'chatsNext', value: next });
  }

  async getDrafts(): Promise<Record<string, string>> {
    return (await this.get<{ value: Record<string, string> }>('kv', 'drafts'))?.value ?? {};
  }

  setDrafts(drafts: Record<string, string>) {
    return this.put('kv', { key: 'drafts', value: drafts });
  }

  async getChats(): Promise<Chat[]> {
    return this.all<Chat>('chats');
  }

  putChats(chats: Chat[]) {
    return this.write('chats', (store) => chats.forEach((chat) => store.put(chat)));
  }

  replaceChats(chats: Chat[]) {
    return this.write(['chats', 'messages', 'history'], (store, tx) => {
      store.clear();
      chats.forEach((chat) => store.put(chat));
      // A full reload means the device may have missed messages: start their history fresh.
      tx.objectStore('messages').clear();
      tx.objectStore('history').clear();
    });
  }

  /** A group deleted for everyone. */
  deleteChat(chatId: number) {
    return this.write('chats', (store) => store.delete(chatId));
  }

  async getMessages(chatId: number): Promise<ChatMessage[]> {
    const db = await this.db;
    if (!db) {
      return [];
    }
    try {
      const index = db.transaction('messages').objectStore('messages').index('chatId');
      return (await settle(index.getAll(chatId))) ?? [];
    } catch {
      return []; // closed by another tab's sign-out or newer version
    }
  }

  putMessages(messages: ChatMessage[]) {
    return this.write('messages', (store) => messages.forEach((m) => store.put(m)));
  }

  getMessage(id: number): Promise<ChatMessage | undefined> {
    return this.get<ChatMessage>('messages', id);
  }

  /** Changes one message, if this device holds it. */
  updateMessage(id: number, change: Partial<ChatMessage>) {
    return this.write('messages', (store) => {
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result) {
          store.put({ ...request.result, ...change });
        }
      };
    });
  }

  /**
   * A message changed: this device's copy of it, if it has one, and the replies that quote it. A
   * message it doesn't have isn't added: alone among newer ones, it would hide the gap between.
   */
  replaceMessage(message: ChatMessage) {
    return this.write('messages', (store) => {
      const cursor = store.index('chatId').openCursor(IDBKeyRange.only(message.chatId));
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (row) {
          const now = requoted(row.value as ChatMessage, message);
          if (now !== row.value) {
            row.update(now);
          }
          row.continue();
        }
      };
    });
  }

  /** Removes a chat's messages up to and including `upTo` (cleared or deleted chats). */
  deleteMessages(chatId: number, upTo: number) {
    return this.write(['messages', 'plain'], (messages, tx) => {
      deleteWhere<ChatMessage>(messages.index('chatId'), chatId, (m) => m.id <= upTo);
      // One without an id yet is still being sent.
      deleteWhere<Plain>(tx.objectStore('plain').index('chatId'), chatId, (p) => p.messageId !== null && p.messageId <= upTo);
    });
  }

  deleteMessageIds(ids: number[]) {
    return this.write(['messages', 'plain'], (messages, tx) => {
      ids.forEach((id) => {
        messages.delete(id);
        deleteWhere<Plain>(tx.objectStore('plain').index('messageId'), id);
      });
    });
  }

  // ---- Encrypted chats -----------------------------------------------------------------------

  /** Whether anything can be kept here. */
  async available(): Promise<boolean> {
    return !!(await this.db);
  }

  /** The kept texts of these ciphertexts, by hash. */
  async getPlain(hashes: string[]): Promise<Map<string, Plain>> {
    if (hashes.length === 0) {
      return new Map();
    }
    const store = (await this.opened()).transaction('plain').objectStore('plain');
    const found = await Promise.all(hashes.map((hash) => sure<Plain | undefined>(store.get(hash))));
    return new Map(found.flatMap((plain) => (plain ? [[plain.hash, plain]] : [])));
  }

  /**
   * One with an id replaces the rows of earlier tries to send it. `newWords`: an edit, so what the
   * message said before goes.
   */
  async putPlain(plain: Plain, newWords = false): Promise<void> {
    await this.surely('plain', (store) => {
      if (plain.messageId !== null) {
        if (plain.clientMessageId) {
          deleteWhere<Plain>(store.index('clientMessageId'), plain.clientMessageId, (p) => p.messageId === null);
        }
        if (newWords) {
          deleteWhere<Plain>(store.index('messageId'), plain.messageId, (p) => p.hash !== plain.hash);
        }
      }
      store.put(plain);
    });
  }

  /** Only the kept text of a message, which was deleted for everyone. */
  deletePlain(messageId: number) {
    return this.write('plain', (store) => deleteWhere<Plain>(store.index('messageId'), messageId));
  }

  async getKeys(): Promise<SealedKeys | undefined> {
    const store = (await this.opened()).transaction('kv').objectStore('kv');
    return (await sure<{ value: SealedKeys } | undefined>(store.get('keys')))?.value;
  }

  setKeys(value: SealedKeys): Promise<void> {
    return this.surely('kv', (store) => store.put({ key: 'keys', value }));
  }

  /** Up to which update this browser has decrypted, whichever tab did it. */
  async getDecryptedSeq(): Promise<number> {
    const store = (await this.opened()).transaction('kv').objectStore('kv');
    return (await sure<{ value: number } | undefined>(store.get('decryptedSeq')))?.value ?? 0;
  }

  setDecryptedSeq(value: number): Promise<void> {
    return this.surely('kv', (store) => store.put({ key: 'decryptedSeq', value }));
  }

  /**
   * The first update this browser went past without being able to decrypt, though it has keys. Once
   * they open again it goes back there, because the server can't send those messages another way.
   */
  async getSkippedSeq(): Promise<number | null> {
    return (await this.get<{ value: number }>('kv', 'skippedSeq'))?.value ?? null;
  }

  async noteSkippedSeq(seq: number): Promise<void> {
    if ((await this.getSkippedSeq()) === null) {
      await this.put('kv', { key: 'skippedSeq', value: seq });
    }
  }

  forgetSkippedSeq() {
    return this.write('kv', (store) => store.delete('skippedSeq'));
  }

  private async opened(): Promise<IDBDatabase> {
    const db = await this.db;
    if (!db) {
      throw new Error('This browser keeps nothing for Huginn');
    }
    return db;
  }

  /** Like `write`, but fails when it isn't stored. */
  private async surely(storeName: string, work: (store: IDBObjectStore) => void): Promise<void> {
    const db = await this.opened();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' });
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Not stored'));
      work(tx.objectStore(storeName));
    });
  }

  async getHasMore(chatId: number): Promise<boolean | null> {
    return (await this.get<{ hasMore: boolean }>('history', chatId))?.hasMore ?? null;
  }

  /** Whether older messages exist on the server beyond what this device holds. */
  setHasMore(chatId: number, hasMore: boolean) {
    return this.put('history', { chatId, hasMore });
  }

  getOutbox(): Promise<OutboxEntry[]> {
    return this.all<OutboxEntry>('outbox');
  }

  putOutbox(entry: OutboxEntry) {
    return this.put('outbox', entry);
  }

  deleteOutbox(clientMessageId: string) {
    return this.write('outbox', (store) => store.delete(clientMessageId));
  }

  private async get<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
    const db = await this.db;
    if (!db) {
      return undefined;
    }
    try {
      return await settle<T>(db.transaction(storeName).objectStore(storeName).get(key));
    } catch {
      return undefined;
    }
  }

  private async all<T>(storeName: string): Promise<T[]> {
    const db = await this.db;
    if (!db) {
      return [];
    }
    try {
      return (await settle<T[]>(db.transaction(storeName).objectStore(storeName).getAll())) ?? [];
    } catch {
      return [];
    }
  }

  private put(storeName: string, value: unknown) {
    return this.write(storeName, (store) => store.put(value));
  }

  private async write(
    storeNames: string | string[],
    work: (store: IDBObjectStore, tx: IDBTransaction) => void,
  ): Promise<void> {
    const db = await this.db;
    if (!db) {
      return;
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(storeNames, 'readwrite');
        const first = Array.isArray(storeNames) ? storeNames[0] : storeNames;
        work(tx.objectStore(first), tx);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => resolve();
      } catch {
        resolve(); // the database was closed mid-way (sign-out); nothing to keep
      }
    });
  }
}

function openDatabase(name: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(name, VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion < 1) {
        db.createObjectStore('kv', { keyPath: 'key' });
        db.createObjectStore('chats', { keyPath: 'id' });
        db.createObjectStore('messages', { keyPath: 'id' }).createIndex('chatId', 'chatId');
        db.createObjectStore('history', { keyPath: 'chatId' });
        db.createObjectStore('outbox', { keyPath: 'clientMessageId' });
      }
      if (oldVersion < 2) {
        const plain = db.createObjectStore('plain', { keyPath: 'hash' });
        plain.createIndex('chatId', 'chatId');
        plain.createIndex('messageId', 'messageId');
        plain.createIndex('clientMessageId', 'clientMessageId');
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // A tab with a newer version of the app (or a sign-out) needs it: don't stand in its way.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

/** Deletes the rows an index has under `key`, or those of them that `which` picks. */
function deleteWhere<T>(index: IDBIndex, key: IDBValidKey, which: (row: T) => boolean = () => true) {
  const cursor = index.openCursor(IDBKeyRange.only(key));
  cursor.onsuccess = () => {
    const row = cursor.result;
    if (row) {
      if (which(row.value as T)) {
        row.delete();
      }
      row.continue();
    }
  };
}

/** Like `settle`, but a failed read is an error, not an answer. */
function sure<T>(request: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error ?? new Error('Not read'));
  });
}

function settle<T>(request: IDBRequest): Promise<T | undefined> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => resolve(undefined);
  });
}
