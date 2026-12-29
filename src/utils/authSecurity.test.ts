import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import { Webhook } from 'standardwebhooks';
import { authEmailHandler } from '../../supabase/functions/auth-email/hook';

// All URLs are inert fixtures. The hook's only transport is dependency-injected.
const signingKey = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;
const settings = { secret: `v1,${signingKey}`, digestSecret: 'unit-test-only'.repeat(3), supabaseUrl: 'https://auth.invalid',
  serviceKey: 'service-fixture', webRedirect: 'https://app.invalid/app/', mailKey: 'mail-fixture', from: 'noreply@example.invalid' };
const signer = new Webhook(signingKey);
function signed(action: string, opts: { timestamp?: number; damage?: boolean; id?: string; email?: string } = {}) {
  const id = opts.id ?? 'fixture-event';
  const date = new Date(opts.timestamp ?? Date.now());
  const body = JSON.stringify({ user: { email: opts.email ?? 'Mailbox@Example.invalid' },
    email_data: { email_action_type: action, token: '123456', token_hash: 'abcd'.repeat(12), redirect_to: 'https://wrong.invalid/' } });
  return new Request('https://hook.invalid/', { method: 'POST', body: opts.damage ? `${body} ` : body, headers: {
    'webhook-id': id, 'webhook-timestamp': String(Math.floor(date.getTime() / 1000)), 'webhook-signature': signer.sign(id, date, body),
  } });
}

test('recovery requires an operator-pinned HTTPS link, not an arbitrary callback', () => {
  for (const webRedirect of ['http://app.invalid/', 'https://user:pass@app.invalid/', 'https://app.invalid/?next=x', 'https://app.invalid/#x']) {
    assert.throws(() => authEmailHandler({ ...settings, webRedirect }), /Invalid configuration/);
  }
});

test('isolated widget returns proof/expiry and its size only to its parent origin on web and Android', () => {
  const script = readFileSync(new URL('../../auth-challenge/widget.js', import.meta.url), 'utf8');
  for (const [origin, innerWidth, theme, size, height, rendered] of [
    ['https://app.invalid', 402, 'light', 'flexible', 65, 'light'],
    ['https://localhost', 271, 'unexpected', 'compact', 140, 'auto'],
  ] as const) {
    const posted: unknown[] = [];
    let receive: (event: unknown) => void;
    let options: { size: string; theme: string; callback: (token: string) => void; 'expired-callback': () => void } | undefined;
    const parent = { postMessage: (event: { type: string; token?: string; height?: number }, target: string) =>
      posted.push([event.type, event.token ?? event.height, target]) };
    const window = { parent, innerWidth, addEventListener: (_: string, handler: typeof receive) => { receive = handler; },
      turnstile: { render: (_: string, value: typeof options) => { options = value; } } };
    runInNewContext(script, { window, document: { createElement: () => ({}), head: { appendChild: tag => tag.onload() } } });
    const data = { type: 'minarth.challenge.start', siteKey: 'fixture', theme };
    receive({ source: {}, origin, data });
    assert.equal(options, undefined);
    receive({ source: parent, origin, data });
    assert.equal(options?.size, size);
    assert.equal(options?.theme, rendered);
    options?.callback('fresh-proof');
    options?.['expired-callback']();
    assert.deepEqual(posted, [['minarth.challenge.size', height, origin],
      ['minarth.challenge.result', 'fresh-proof', origin], ['minarth.challenge.result', '', origin]]);
  }
});

test('only fresh signed recognized mail events may reach quota or mail services', async () => {
  const hook = authEmailHandler(settings, () => { throw assert.fail('Unexpected outbound call'); });
  for (const request of [new Request('https://hook.invalid', { method: 'POST', body: '{}' }),
    signed('recovery', { damage: true }), signed('signup', { timestamp: Date.now() - 600_000 })]) {
    assert.equal((await hook(request)).status, 401);
  }
  assert.equal((await hook(signed('email_change'))).status, 400);
});

test('quota denial is private and reservation or transport failure cannot fall back to SMTP', async () => {
  for (const [reservation, status] of [[false, 200], [null, 503], ['unexpected', 503], ['offline', 503]] as const) {
    let calls = 0;
    const hook = authEmailHandler(settings, async url => {
      calls++;
      assert.equal(String(url), `${settings.supabaseUrl}/rest/v1/rpc/reserve_auth_email`);
      if (reservation === 'offline') throw new Error('secret data');
      return Response.json(reservation);
    });
    const result = await hook(signed('recovery'));
    assert.equal(result.status, status);
    const text = await result.text();
    if (status === 200) assert.equal(text, '{}');
    assert.doesNotMatch(text, /secret data|mailbox|quota|limit/i);
    assert.equal(calls, 1);
  }
});

test('signed sends share normalized buckets across Auth routes, retain native code and fixed web link', async () => {
  const reservations: { recipient_digest: string; mail_bucket: string }[] = [];
  let action = '';
  const hook = authEmailHandler(settings, async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(url).startsWith(settings.supabaseUrl)) {
      assert.doesNotMatch(String(init.body), /mailbox|123456|example.invalid/i);
      assert.match(body.recipient_digest, /^[0-9a-f]{64}$/);
      reservations.push(body);
      return Response.json(true);
    }
    assert.equal(String(url), 'https://api.resend.com/emails');
    assert.equal(new Headers(init?.headers).get('idempotency-key'), 'auth-email/fixture-event');
    assert.deepEqual(body.to, ['mailbox@example.invalid']);
    assert.match(body.text, /123456/);
    if (action === 'recovery') {
      const link = new URL(body.text.match(/https:\/\/\S+/)[0]);
      assert.equal(link.origin, settings.supabaseUrl);
      assert.equal(link.pathname, '/auth/v1/verify');
      assert.equal(link.searchParams.get('redirect_to'), settings.webRedirect);
      assert.equal(link.searchParams.get('type'), 'recovery');
    }
    return Response.json({});
  });
  for (action of ['signup', 'magiclink', 'email', 'reauthentication', 'recovery']) {
    assert.equal(await (await hook(signed(action, { email: action === 'magiclink' ? ' mailbox@example.invalid ' : undefined }))).text(), '{}');
  }
  assert.equal(new Set(reservations.map(row => row.recipient_digest)).size, 1);
  assert.deepEqual(reservations.map(row => row.mail_bucket), ['otp', 'otp', 'otp', 'otp', 'reset']);
});

test('Postgres meters retries, independent recipients/actions and UTC day rollover; clients cannot read or reserve', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create function public.registration_email_exists(text) returns boolean language sql as 'select true';`);
    const migration = readFileSync(new URL('../../supabase_auth_security.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    const reserve = async (bucket: string, id: string, email = 'a') => {
      const { rows } = await db.query<{ ok: boolean }>('select public.reserve_auth_email($1,$2,$3) ok', [email.repeat(64), bucket, id]);
      return rows[0].ok;
    };
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(reserve('reset', 'bad'), /permission denied/);
      await assert.rejects(db.exec('select * from minarth_auth_private.daily_mail'), /permission denied/);
      await assert.rejects(db.exec(`select public.registration_email_exists('a')`), /does not exist/);
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    const grants = await Promise.all(Array.from({ length: 10 }, (_, i) => reserve('otp', `request-${i}`)));
    assert.equal(grants.filter(Boolean).length, 5);
    assert.equal(await reserve('otp', `request-${grants.indexOf(true)}`), true);
    assert.equal(await reserve('otp', 'more'), false);
    assert.equal(await reserve('otp', 'more', 'b'), true);
    for (let i = 0; i < 3; i++) assert.equal(await reserve('reset', `reset-${i}`), true);
    assert.equal(await reserve('reset', 'more'), false);
    await db.exec("reset role; update minarth_auth_private.daily_mail set utc_day=utc_day - 1; set role service_role");
    assert.equal(await reserve('otp', 'new-day'), true);
    await db.exec('reset role');
    assert.equal((await db.query('select * from minarth_auth_private.daily_mail')).rows.length, 1);
  } finally { await db.close(); }
});
