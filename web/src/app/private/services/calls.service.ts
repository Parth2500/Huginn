import { Injectable, computed, inject, signal } from '@angular/core';
import { Call, PastCall } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { mayDisturb } from '../helpers/notify-rules';
import { ChatsStore } from '../state/chats.store';
import { ChatService } from './chat.service';
import { CustomSocketService } from './custom-socket.service';
import { NotificationsService } from './notifications.service';
import { CallSignal, VoiceLink } from './voice-link';

const CONNECT_TIMEOUT_MS = 20_000;
/** The server stops a ring after 45 seconds; this is for a page that lost its connection. */
const RING_LIMIT_MS = 60_000;
/** How long the reason a call failed stays on screen before it hangs up. */
const CLOSE_AFTER_FAILURE_MS = 4000;
const RING_EVERY_MS = 2500;
const OFFLINE = "You're offline. Try again when the connection is back.";

export type CallPhase = 'incoming' | 'calling' | 'connecting' | 'active' | 'failed';

interface LiveCall {
  call: Call;
  peer: IUser;
  incoming: boolean;
}

/**
 * The one-to-one audio call this page is ringing for or in. The server keeps the call's state and
 * the rules; this follows it as the Android app does (SyncEngine, CallController). A person's
 * other tabs and phones ring too, and only the one that answered opens its microphone.
 */
@Injectable({ providedIn: 'root' })
export class CallsService {
  private readonly socket = inject(CustomSocketService);
  private readonly chats = inject(ChatsStore);
  private readonly chat = inject(ChatService);
  private readonly notifications = inject(NotificationsService);

  /** Null when there is no call. Ending clears it; the chat keeps the history line. */
  readonly live = signal<LiveCall | null>(null);
  readonly muted = signal(false);
  /** When the voice came up. */
  readonly connectedAt = signal<number | null>(null);
  readonly failure = signal<string | null>(null);
  /** Waiting for the microphone prompt or the server, so a second click does nothing. */
  readonly busy = signal(false);
  readonly phase = computed<CallPhase | null>(() => {
    const live = this.live();
    if (!live) {
      return null;
    }
    if (live.call.state === 'ringing') {
      return live.incoming ? 'incoming' : 'calling';
    }
    return this.failure() ? 'failed' : this.connectedAt() ? 'active' : 'connecting';
  });

  private microphone: MediaStream | null = null;
  private voice: VoiceLink | null = null;
  /** Signals that came before the voice was set up. */
  private early: CallSignal[] = [];
  private relays: ReturnType<CallsService['askRelays']> | undefined;
  private accepting: number | undefined;
  private ringer: ReturnType<typeof setInterval> | undefined;
  private limit: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.socket.on('call.incoming', ({ call, from }: { call: Call; from: { id: number; name: string } }) => {
      if (!this.live()) {
        const known = this.chats.directWith(from.id)?.members.find((m) => m.Id === from.id);
        this.begin({ call, peer: known ?? { Id: from.id, displayName: from.name }, incoming: true });
      }
    });
    this.socket.on('call.state', ({ call }: { call: Call }) => this.changed(call));
    this.socket.on('call.signal', ({ callId, data }: { callId: number; data: CallSignal }) => {
      if (callId !== this.live()?.call.id) {
        return;
      }
      if (this.voice) {
        this.voice.receive(data);
      } else {
        this.early.push(data);
      }
    });
    // Back after a dropped connection: the call may have moved on meanwhile.
    this.socket.on('hello', () => void this.check());
    window.addEventListener('pagehide', () => this.leave());
  }

  /** The calls you made and got, newest first; null when they couldn't load. */
  async history(): Promise<PastCall[] | null> {
    const result = await this.socket.request<{ calls: PastCall[] }>('calls.list');
    return result.ok ? result.calls : null;
  }

  /** Rings someone. Returns why not, or null once it is ringing. */
  async start(peer: IUser): Promise<string | null> {
    if (this.live() || this.busy()) {
      return null;
    }
    return this.withMicrophone(async (microphone) => {
      const result = await this.socket.request<{ call: Call }>('call.start', { userId: peer.Id });
      if (!result.ok) {
        return result.error === 'offline' ? OFFLINE : result.error;
      }
      this.microphone = microphone;
      this.begin({ call: result.call, peer, incoming: false });
      return null;
    });
  }

  /** Answers. Only the server's yes to this page makes the call active here: see `changed`. */
  async accept(): Promise<string | null> {
    const id = this.live()?.call.id;
    if (this.phase() !== 'incoming' || this.busy()) {
      return null;
    }
    return this.withMicrophone(async (microphone) => {
      if (this.live()?.call.id !== id) {
        return 'This call is no longer ringing.'; // it ended while the browser asked
      }
      this.accepting = id;
      const result = await this.socket.request<{ call: Call }>('call.accept', { callId: id });
      this.accepting = undefined;
      const live = this.live();
      if (live?.call.id !== id) {
        return result.ok ? null : result.error;
      }
      if (!result.ok) {
        if (result.error === 'offline') {
          void this.check();
          return OFFLINE;
        }
        this.clear(); // answered elsewhere, or over
        return result.error;
      }
      this.microphone = microphone;
      this.move(live!, result.call);
      return null;
    });
  }

  /** Declines, cancels or hangs up. The call is gone here even if the server couldn't be told. */
  hangUp() {
    const live = this.live();
    if (live) {
      const event = this.phase() === 'incoming' ? 'call.decline' : 'call.end';
      void this.socket.request(event, { callId: live.call.id });
      this.clear();
    }
  }

  /** Signing out or closing the page: a call that is only ringing here may be answered elsewhere. */
  leave() {
    if (this.phase() === 'incoming') {
      this.clear();
    } else {
      this.hangUp();
    }
  }

  toggleMute() {
    this.muted.update((on) => !on);
    this.microphone?.getAudioTracks().forEach((track) => (track.enabled = !this.muted()));
  }

  /** Runs `use` with the microphone, and closes it again if the call didn't take it. */
  private async withMicrophone(use: (microphone: MediaStream) => Promise<string | null>) {
    if (!navigator.mediaDevices) {
      return 'Calls need HTTPS, or localhost.';
    }
    this.busy.set(true);
    try {
      const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
      try {
        return await use(microphone);
      } finally {
        if (this.microphone !== microphone) {
          stop(microphone);
        }
      }
    } catch (error) {
      return (error as DOMException).name === 'NotFoundError'
        ? 'No microphone found.'
        : 'Microphone access is needed for calls.';
    } finally {
      this.busy.set(false);
    }
  }

  private begin(live: LiveCall) {
    this.live.set(live);
    // Asked for now, so it is in hand before the voice has to start.
    this.relays = this.askRelays();
    this.limit = setTimeout(() => this.hangUp(), RING_LIMIT_MS);
    const settings = this.chat.notificationSettings();
    if (live.incoming && settings.notifySounds && mayDisturb(settings, new Date())) {
      const ring = () => this.notifications.beep(1, 0.3);
      ring();
      this.ringer = setInterval(ring, RING_EVERY_MS);
    }
  }

  private changed(call: Call) {
    const live = this.live();
    if (live?.call.id !== call.id) {
      return;
    }
    if (call.state === 'active' && this.phase() === 'incoming') {
      // Answered. If this page is asking to, its reply decides; otherwise another device did, and
      // this one must stop ringing and never open its microphone.
      if (this.accepting !== call.id) {
        this.clear();
      }
      return;
    }
    this.move(live!, call);
  }

  private move(live: LiveCall, call: Call) {
    if (call.state === 'ended') {
      this.clear();
      return;
    }
    this.live.set({ ...live, call });
    if (call.state === 'active' && live.call.state === 'ringing') {
      void this.connect(!live.incoming);
    }
  }

  private async check() {
    const callId = this.live()?.call.id;
    if (callId !== undefined) {
      const result = await this.socket.request<{ call: Call }>('call.get', { callId });
      if (result.ok) {
        this.changed(result.call);
      }
    }
  }

  /** The server's voice relay: empty when it has none, null when it didn't answer. */
  private async askRelays(): Promise<RTCIceServer[] | null> {
    const result = await this.socket.request<{ servers: RTCIceServer[] }>('call.ice');
    return result.ok ? result.servers : null;
  }

  private async connect(initiator: boolean) {
    const callId = this.live()!.call.id;
    clearInterval(this.ringer);
    clearTimeout(this.limit);
    this.limit = setTimeout(() => this.fail("Couldn't connect. Are you both on Tailscale?"), CONNECT_TIMEOUT_MS);
    const relays = (await this.relays) ?? (await this.askRelays());
    if (this.live()?.call.id !== callId || !this.microphone) {
      return; // hung up meanwhile
    }
    if (!relays) {
      // Not the same as having none: going straight would show the other person your address.
      this.fail("Couldn't reach the server to connect the call.");
      return;
    }
    try {
      this.voice = new VoiceLink(
        relays,
        this.microphone,
        (data) => void this.socket.request('call.signal', { callId, data }),
        (state) => {
          if (state === 'failed') {
            this.fail('The voice connection failed.');
          } else if (!this.failure()) {
            clearTimeout(this.limit);
            this.connectedAt.update((at) => at ?? Date.now());
          }
        },
      );
      this.early.splice(0).forEach((data) => this.voice!.receive(data));
      if (initiator) {
        await this.voice.offer();
      }
    } catch (error) {
      console.warn('Call setup failed', error);
      if (this.live()?.call.id === callId) {
        this.fail("Couldn't start the call.");
      }
    }
  }

  private fail(reason: string) {
    this.failure.set(reason);
    clearTimeout(this.limit);
    this.limit = setTimeout(() => this.hangUp(), CLOSE_AFTER_FAILURE_MS);
  }

  private clear() {
    clearInterval(this.ringer);
    clearTimeout(this.limit);
    this.voice?.close();
    this.voice = null;
    if (this.microphone) {
      stop(this.microphone);
      this.microphone = null;
    }
    this.early = [];
    this.live.set(null);
    this.muted.set(false);
    this.connectedAt.set(null);
    this.failure.set(null);
  }
}

const stop = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());
