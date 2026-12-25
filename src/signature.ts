import { createHmac, timingSafeEqual } from 'node:crypto';

export function computeTwilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function validateTwilioSignature(authToken: string, url: string, params: Record<string, string>, header: string | undefined): boolean {
  if (!header) return false;
  return safeEq(computeTwilioSignature(authToken, url, params), header);
}

export const TOKEN_TTL_S = 300;

/** Short-lived token binding a WebSocket session to a call the webhook accepted. */
export function makeSessionToken(secret: string, callSid: string, nowMs = Date.now()): string {
  const exp = Math.floor(nowMs / 1000) + TOKEN_TTL_S;
  const mac = createHmac('sha256', secret).update(`${callSid}.${exp}`).digest('hex');
  return `${exp}.${mac}`;
}

export function verifySessionToken(secret: string, callSid: string, token: string | undefined, nowMs = Date.now()): boolean {
  if (!token) return false;
  const [expS, mac] = token.split('.');
  const exp = Number(expS);
  if (!mac || !Number.isFinite(exp) || exp < Math.floor(nowMs / 1000)) return false;
  const want = createHmac('sha256', secret).update(`${callSid}.${exp}`).digest('hex');
  return safeEq(want, mac);
}
