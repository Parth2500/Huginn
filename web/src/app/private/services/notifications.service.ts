import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom, Subject } from 'rxjs';
import { Notice } from 'src/app/models/chat.interface';
import { bannerAllowed, dismiss, keyBytes, notifyAction, Snooze } from '../helpers/notify-rules';
import { ChatService } from './chat.service';

const SNOOZE_KEY = 'huginn.notifyBanner';
/** This device's master switch. It isn't a server setting: each device chooses for itself. */
const OFF_KEY = 'huginn.notifyOff';

/** How long a notification waits for its message to be decrypted, before it goes without words. */
const DECRYPT_MS = 3000;

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
};

export type Permission = NotificationPermission | 'unsupported';

/**
 * Browser notifications (product-spec.md §6): permission, this browser's Web Push subscription,
 * and what a tab does with a `notify`. The service worker (public/sw.js) shows them.
 */
@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private readonly http = inject(HttpClient);
  private readonly chat = inject(ChatService);

  readonly supported =
    typeof Notification !== 'undefined' && !!globalThis.navigator?.serviceWorker;
  readonly permission = signal<Permission>(
    this.supported ? Notification.permission : 'unsupported',
  );
  readonly enabled = signal(read(OFF_KEY) === null);
  private readonly snooze = signal<Snooze>(readSnooze());
  /** A clicked notification asks for this chat. */
  readonly open = new Subject<number>();

  private audio: AudioContext | undefined;

  constructor() {
    this.chat.notify.subscribe((notice) => void this.onNotify(notice));
    this.chat.read.subscribe((chatId) => void this.close(`chat-${chatId}`));
    if (this.supported) {
      navigator.serviceWorker.addEventListener('message', ({ data }) => {
        if (data?.type === 'open-chat') {
          this.open.next(data.chatId);
        }
      });
    }
  }

  /**
   * On every dashboard start. The server's subscription belongs to the session, so a new sign-in
   * has to send it again even though the browser still has it.
   */
  async start() {
    if (!this.supported) {
      return;
    }
    this.permission.set(Notification.permission);
    try {
      await navigator.serviceWorker.register('sw.js');
      if (this.enabled() && this.permission() === 'granted') {
        await this.subscribe();
      }
    } catch (error) {
      console.warn('Notifications unavailable', error); // open tabs still work without push
    }
  }

  /** Signing out: nothing of this account stays on screen, and no push arrives for it. */
  async stop() {
    await this.close();
    const subscription = await this.subscription();
    await subscription?.unsubscribe();
  }

  bannerDue() {
    return (
      this.permission() === 'default' && this.enabled() && bannerAllowed(this.snooze(), Date.now())
    );
  }

  notNow() {
    this.snooze.update((snooze) => dismiss(snooze, Date.now()));
    write(SNOOZE_KEY, JSON.stringify(this.snooze()));
  }

  /** Call from a click: browsers only show the permission prompt for a user gesture. */
  async turnOn(): Promise<Permission> {
    if (!this.supported) {
      return 'unsupported';
    }
    const permission = await Notification.requestPermission();
    this.permission.set(permission);
    if (permission === 'granted') {
      this.enabled.set(true);
      write(OFF_KEY, null);
      await this.start();
    }
    return permission;
  }

  async turnOff() {
    this.enabled.set(false);
    write(OFF_KEY, '1');
    const subscription = await this.subscription();
    if (subscription) {
      await firstValueFrom(
        this.http.delete('api/notifications/subscription', {
          body: { endpoint: subscription.endpoint },
        }),
      ).catch(() => undefined); // the push service reports it gone on the next send
      await subscription.unsubscribe();
    }
    await this.close();
  }

  private async subscription(): Promise<PushSubscription | null | undefined> {
    if (!this.supported) {
      return null;
    }
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.pushManager?.getSubscription();
  }

  private async subscribe() {
    const { publicKey } = await firstValueFrom(
      this.http.get<{ publicKey: string | null }>('api/notifications/push-key'),
    );
    if (!publicKey) {
      return; // Web Push is off on this server
    }
    const { pushManager } = await navigator.serviceWorker.ready;
    const key = keyBytes(publicKey);
    let subscription = await pushManager.getSubscription();
    const old = subscription?.options.applicationServerKey;
    // New server keys void the old subscription.
    if (subscription && old && String(new Uint8Array(old)) !== String(key)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    await firstValueFrom(
      this.http.put('api/notifications/subscription', subscription.toJSON()),
    );
  }

  private async onNotify(notice: Notice) {
    const action = notifyAction(
      this.chat.isLookingAt(notice.chatId),
      document.visibilityState === 'visible',
    );
    if (!this.enabled()) {
      return;
    }
    const chime = this.chime(notice, action === 'nothing');
    if (action === 'system' && this.permission() === 'granted') {
      if (notice.encrypted) {
        notice = { ...notice, body: await this.chat.previewOf(notice, DECRYPT_MS) };
      }
      const registration = await navigator.serviceWorker.getRegistration();
      registration?.active?.postMessage({ type: 'notify', notice });
    }
    await chime;
  }

  /**
   * One sound per message across tabs: the first to take the lock owns it, and a tab showing the
   * chat takes it first, silently. Hidden tabs wait a little to let it.
   */
  private async chime(notice: Notice, silent: boolean) {
    if (!silent && !notice.sound) {
      return;
    }
    if (!silent && document.visibilityState !== 'visible') {
      await new Promise((done) => setTimeout(done, 200));
    }
    await navigator.locks?.request(
      `huginn-sound-${notice.messageId}`,
      { ifAvailable: true },
      async (lock) => {
        if (lock) {
          if (!silent) {
            this.beep();
          }
          await new Promise((done) => setTimeout(done, 1000));
        }
      },
    );
  }

  /** A short, quiet blip. Silent until the page has had a gesture, as browsers require. */
  beep(seconds = 0.15, loudness = 0.08) {
    if (typeof AudioContext === 'undefined') {
      return;
    }
    const audio = (this.audio ??= new AudioContext());
    void audio.resume();
    if (audio.state !== 'running') {
      return;
    }
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = 880;
    volume.gain.setValueAtTime(loudness, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + seconds);
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + seconds);
  }

  /** Closes this chat's notification, or all of them. */
  private async close(tag?: string) {
    if (!this.supported) {
      return;
    }
    const registration = await navigator.serviceWorker.getRegistration();
    const shown = (await registration?.getNotifications(tag ? { tag } : {})) ?? [];
    shown.forEach((notification) => notification.close());
  }
}

function readSnooze(): Snooze {
  try {
    const saved = JSON.parse(read(SNOOZE_KEY) ?? 'null') as Snooze | null;
    if (saved && typeof saved.dismissals === 'number' && typeof saved.until === 'number') {
      return saved;
    }
  } catch {
    // Unreadable: start over.
  }
  return { dismissals: 0, until: 0 };
}
