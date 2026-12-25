import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { ExternalIdentity } from './auth-provider';

/** Long enough for the browser to open the app, and for the app to ask. */
export const HANDOFF_TTL_MS = 60 * 1000;

interface Handoff {
  challenge: string;
  identity: ExternalIdentity;
  expiresAt: number;
}

/** A PKCE S256 challenge: 32 bytes as base64url. */
export const isChallenge = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{43}$/.test(value);

/**
 * Hands a finished Heimdall sign-in from the phone's browser to the Android app. The browser only
 * carries a one-time code; the app proves it started this sign-in with the verifier behind the
 * challenge, so another app that catches the link gets nothing (RFC 7636, RFC 8252).
 *
 * shortcut: the codes live in this process, like the sign-in limiter's counts; they need a shared
 * store when there is a second API server.
 */
@Injectable()
export class AppHandoff {
  private readonly waiting = new Map<string, Handoff>();

  start(challenge: string, identity: ExternalIdentity): string {
    const now = Date.now();
    for (const [code, handoff] of this.waiting) {
      if (handoff.expiresAt <= now) {
        this.waiting.delete(code);
      }
    }
    const code = randomBytes(32).toString('base64url');
    this.waiting.set(code, {
      challenge,
      identity,
      expiresAt: now + HANDOFF_TTL_MS,
    });
    return code;
  }

  /** Who signed in, once. A wrong verifier uses the code up too. */
  finish(code: unknown, verifier: unknown): ExternalIdentity | null {
    if (typeof code !== 'string' || typeof verifier !== 'string') {
      return null;
    }
    const handoff = this.waiting.get(code);
    this.waiting.delete(code);
    if (!handoff || handoff.expiresAt <= Date.now()) {
      return null;
    }
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    return challenge === handoff.challenge ? handoff.identity : null;
  }
}
