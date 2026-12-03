import { Webhook } from 'standardwebhooks';

type Settings = {
  secret: string; digestSecret: string; supabaseUrl: string; serviceKey: string;
  webRedirect: string; mailKey: string; from: string;
};
type MailEvent = {
  user?: { email?: string }; email_data?: { email_action_type?: string; token?: string; token_hash?: string };
};
const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const failed = (status: number) => json({ error: { http_code: status, message: 'Email request unavailable.' } }, status);

function httpsUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Invalid configuration');
  return url;
}

async function digestEmail(email: string, secret: string) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes.encode(email)));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

async function signedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Empty request');
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 128 * 1024) { await reader.cancel(); throw new Error('Oversized request'); }
    parts.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { body.set(part, offset); offset += part.length; }
  return new TextDecoder('utf-8', { fatal: true }).decode(body);
}

// Verify the signature and timestamp over the original bytes before parsing, metering
// or sending. The signed hook is the sole email path, not a public mail proxy.
export function authEmailHandler(settings: Settings, send: typeof fetch = fetch) {
  const authUrl = httpsUrl(settings.supabaseUrl);
  const webUrl = httpsUrl(settings.webRedirect);
  if (!settings.secret.startsWith('v1,whsec_') || settings.digestSecret.length < 32 ||
      !settings.serviceKey || !settings.mailKey || !settings.from) throw new Error('Missing Auth email configuration');
  const verifier = new Webhook(settings.secret.slice('v1,'.length));
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return failed(405);
    const id = request.headers.get('webhook-id');
    if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !request.headers.has('webhook-signature')) return failed(401);
    let event: MailEvent;
    try {
      const body = await signedBody(request);
      event = verifier.verify(body, Object.fromEntries(request.headers.entries())) as MailEvent;
    } catch { return failed(401); }

    try {
      const email = event.user?.email?.trim().toLowerCase();
      const data = event.email_data;
      const action = data?.email_action_type;
      const bucket = action === 'recovery' ? 'reset' :
        ['signup', 'magiclink', 'email', 'reauthentication'].includes(action ?? '') ? 'otp' : null;
      // Unsupported flows (e.g. email change or invite) cannot become an unmetered
      // send or receive a token intended for a different recipient.
      if (!email || email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email) ||
          !bucket || !data?.token || !/^\d{6,10}$/.test(data.token)) return failed(400);

      let text = `Your MINARTH verification code: ${data.token}\n\nIgnore this message if you did not request it.`;
      if (bucket === 'reset') {
        if (!data.token_hash || !/^[A-Za-z0-9_-]{16,256}$/.test(data.token_hash)) return failed(400);
        const link = new URL('/auth/v1/verify', authUrl);
        link.search = new URLSearchParams({ token: data.token_hash, type: 'recovery', redirect_to: webUrl.href }).toString();
        text = `Your MINARTH password recovery code: ${data.token}\n\nEnter it in the Android app, or open this link on the web:\n${link.href}\n\nIgnore this message if you did not request it.`;
      }

      const reserve = await send(new URL('/rest/v1/rpc/reserve_auth_email', authUrl), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
        headers: { 'content-type': 'application/json', apikey: settings.serviceKey, authorization: `Bearer ${settings.serviceKey}` },
        body: JSON.stringify({ recipient_digest: await digestEmail(email, settings.digestSecret), mail_bucket: bucket, delivery_id: id }),
      });
      if (!reserve.ok) return failed(503);
      const accepted = await reserve.json();
      if (accepted === false) return json({}); // Same success as a delivered email; never expose victim/day state.
      if (accepted !== true) return failed(503);
      const delivered = await send('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2500),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.mailKey}`, 'Idempotency-Key': `auth-email/${id}` },
        body: JSON.stringify({ from: settings.from, to: [email],
          subject: bucket === 'reset' ? 'MINARTH password recovery' : 'MINARTH verification code', text }),
      });
      return delivered.ok ? json({}) : failed(503);
    } catch { return failed(503); }
  };
}
