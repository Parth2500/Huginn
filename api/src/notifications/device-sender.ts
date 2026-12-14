import { Injectable, Logger } from '@nestjs/common';
import { importPKCS8, SignJWT } from 'jose';
import { PushOutcome } from './push-sender';

/** Sends one push to an Android device. Replaced by a fake in the API end-to-end tests. */
export abstract class DeviceSender {
  abstract get enabled(): boolean;
  abstract send(
    token: string,
    data: Record<string, string>,
  ): Promise<PushOutcome>;
}

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/**
 * Firebase Cloud Messaging, HTTP v1. FIREBASE_SERVICE_ACCOUNT is the service-account JSON in
 * base64; unset means off. Messages are data-only, so the app decides what to show, and high
 * priority, so they arrive while the phone dozes.
 */
@Injectable()
export class FcmSender extends DeviceSender {
  private readonly logger = new Logger(FcmSender.name);
  private readonly account = readAccount();
  private access: { token: string; until: number } | null = null;

  get enabled(): boolean {
    return this.account !== null;
  }

  async send(token: string, data: Record<string, string>) {
    if (!this.account) {
      return 'failed' as const;
    }
    try {
      const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${await this.accessToken()}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              data,
              android: { priority: 'HIGH', ttl: '86400s' },
            },
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (response.ok) {
        return 'sent' as const;
      }
      // UNREGISTERED: the app was removed or the token replaced.
      if (response.status === 404) {
        return 'gone' as const;
      }
      this.logger.warn(`Device push failed (${response.status})`);
    } catch (error) {
      this.logger.warn(
        `Device push failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
    return 'failed' as const;
  }

  /** An OAuth access token, kept until a minute before it expires. */
  private async accessToken(): Promise<string> {
    if (this.access && this.access.until > Date.now()) {
      return this.access.token;
    }
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(this.account.client_email)
      .setAudience(TOKEN_URL)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(await importPKCS8(this.account.private_key, 'RS256'));
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(
        `Google refused the service account (${response.status})`,
      );
    }
    const body = (await response.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.access = {
      token: body.access_token,
      until: Date.now() + (body.expires_in - 60) * 1000,
    };
    return body.access_token;
  }
}

function readAccount(): ServiceAccount | null {
  const value = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!value) {
    return null;
  }
  try {
    const account = JSON.parse(
      Buffer.from(value, 'base64').toString('utf8'),
    ) as ServiceAccount;
    if (account.project_id && account.client_email && account.private_key) {
      return account;
    }
  } catch {
    // Falls through to the warning; the value itself is a secret and isn't logged.
  }
  new Logger(FcmSender.name).warn(
    'FIREBASE_SERVICE_ACCOUNT is not a base64 service-account file; Android push is off.',
  );
  return null;
}
