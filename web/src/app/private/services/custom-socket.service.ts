import { ApplicationRef, inject, Injectable } from '@angular/core';
import { Socket, SocketIoConfig } from 'ngx-socket-io';
import { Ack } from 'src/app/models/chat.interface';

/** How long a request waits for its acknowledgement before it counts as failed. */
const ACK_TIMEOUT_MS = 10_000;
/** Told to slow down for at most this many seconds, a request waits and tries again by itself. */
const MAX_WAIT_S = 5;
const MAX_TRIES = 5;

// Same origin as the app (the dev server and the production proxy forward /socket.io to the API),
// so the browser sends the session cookie with the handshake.
const config: SocketIoConfig = {
  url: '/',
  options: {
    autoConnect: false,
  },
};

@Injectable({
  providedIn: 'root',
})
export class CustomSocketService extends Socket {
  constructor() {
    super(config, inject(ApplicationRef));
    // Hear only about the people on screen (`presence.watch`), not about every contact.
    this.ioSocket.auth = { presence: 'watch' };
  }

  private userId: number | undefined;

  /** (Re)connect as this person; switching accounts in one tab starts a fresh connection. */
  connectAs(userId: number) {
    if (this.ioSocket.active && this.userId === userId) {
      return;
    }
    if (this.ioSocket.active) {
      this.disconnect();
    }
    this.userId = userId;
    this.connect();
  }

  override disconnect() {
    this.userId = undefined;
    return super.disconnect();
  }

  /**
   * A protocol v1 request: resolves with the server's acknowledgement, or with
   * `{ ok: false, error: 'offline' }` when the socket is down or the server doesn't answer in time.
   * Going too fast for the server only delays it, unless the wait is long or keeps coming back.
   * Nothing is queued while offline; callers that must not lose a request (sends) keep an outbox.
   */
  async request<T extends object>(event: string, data: object = {}): Promise<Ack<T>> {
    const { userId } = this;
    for (let tries = 1; ; tries++) {
      // After a wait, someone else may be signed in: this was not theirs to send.
      if (!this.ioSocket.connected || this.userId !== userId) {
        return { ok: false, error: 'offline' };
      }
      let ack: Ack<T>;
      try {
        ack = await this.ioSocket.timeout(ACK_TIMEOUT_MS).emitWithAck(event, data);
      } catch {
        return { ok: false, error: 'offline' };
      }
      const wait = ack.ok ? undefined : ack.retryAfter;
      if (!wait || wait > MAX_WAIT_S || tries === MAX_TRIES) {
        return ack;
      }
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    }
  }
}
