import { createHmac } from 'crypto';

const LIFETIME_SECONDS = 3600;

/**
 * Relay credentials in coturn's time-limited form (use-auth-secret): the username is an
 * expiry and who it is for, the credential is its HMAC. Nothing is stored, and a leaked one
 * stops working within the hour. Null when no relay is set up.
 */
export function relayFor(userId: number) {
  const { TURN_URL: url, TURN_SECRET: secret } = process.env;
  if (!url || !secret) return null;
  const username = `${Math.floor(Date.now() / 1000) + LIFETIME_SECONDS}:${userId}`;
  return {
    urls: [`${url}?transport=udp`],
    username,
    credential: createHmac('sha1', secret).update(username).digest('base64'),
  };
}
