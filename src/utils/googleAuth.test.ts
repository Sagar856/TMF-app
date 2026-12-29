import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import type * as GoogleAuth from '../services/googleAuth';
import { sessionNeedsTwoStep } from './twoStep';

const bundle = buildSync({
  entryPoints: [fileURLToPath(new URL('../services/googleAuth.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_SUPABASE_URL: 'https://test.supabase.co', VITE_SUPABASE_ANON_KEY: 'test',
    VITE_GOOGLE_WEB_CLIENT_ID: 'test.apps.googleusercontent.com' }) },
}).outputFiles[0].text;
const user = { id: 'one', email: 'member@workspace.test', email_confirmed_at: '2026-01-01', factors: [{ status: 'verified' }] };
const session = { user, access_token: 'aal1', refresh_token: 'refresh', provider_token: 'not-for-app-storage' };
const grant = { data: { session, user }, error: null };
const returnUrl = new URL('https://app.test/TMF-app/google-auth.html?code=test-code');
const require = createRequire(import.meta.url);

function harness(native = false) {
  const module = { exports: {} };
  const store = new Map<string, string>();
  const sessionStorage = { getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) };
  const navigations: string[] = [];
  const location = { href: 'https://app.test/TMF-app/?delete-account', assign: (url: string) => { navigations.push(url); } };
  const promoted: unknown[] = [];
  const auth = {
    getSession: async () => ({ data: { session: null }, error: null }),
    setSession: async (tokens: unknown) => { promoted.push(tokens); return grant; },
  };
  const provider = {
    signInWithOAuth: async (options: { provider: string; options: { redirectTo: string } }) => {
      assert.equal(options.provider, 'google');
      assert.equal(options.options.redirectTo, 'https://app.test/TMF-app/google-auth.html');
      return { data: { url: 'https://test.supabase.co/auth/v1/authorize' }, error: null };
    },
    exchangeCodeForSession: async (code: string) => { assert.equal(code, 'test-code'); return grant; },
    signInWithIdToken: async ({ provider, token, nonce }: { provider: string; token: string; nonce: string }) => {
      assert.equal(provider, 'google');
      assert.equal(token, 'credential');
      assert.equal(createHash('sha256').update(nonce).digest('hex'), sentNonce);
      return grant;
    },
  };
  let sentNonce = '';
  const plugin = { chooseAccount: async ({ nonce }: { nonce: string }) => { sentNonce = nonce; return { idToken: 'credential' }; } };
  const settings = { ok: true, external: { email: true, google: true } as Record<string, boolean> };
  const settingsRequests: { url: string; apikey?: string }[] = [];
  const fetch = async (url: string, init?: { headers?: Record<string, string> }) => {
    settingsRequests.push({ url, apikey: init?.headers?.apikey });
    return { ok: settings.ok, json: async () => ({ external: settings.external }) };
  };
  runInNewContext(bundle, { module, exports: module.exports, window: { location }, sessionStorage, URL, crypto: webcrypto, TextEncoder, console, fetch,
    require: (name: string) => name === '@capacitor/core' ? { Capacitor: { isNativePlatform: () => native, getPlatform: () => native ? 'android' : 'web' },
      registerPlugin: () => plugin } : name === '@supabase/supabase-js' ? {
      createClient: (_url: string, _key: string, options?: { auth: { storageKey: string; storage?: Storage; flowType: string } }) => {
        if (!options) return { auth };
        assert.equal(options.auth.flowType, 'pkce');
        if (options.auth.storage) {
          const adapter = options.auth.storage;
          const key = options.auth.storageKey;
          const start = provider.signInWithOAuth;
          return { auth: { ...provider, signInWithOAuth: (...args: Parameters<typeof start>) => {
            adapter.setItem(`${key}-code-verifier`, 'verifier'); return start(...args);
          } } };
        }
        return { auth: provider };
      },
    } : require(name),
  });
  return { api: module.exports as typeof GoogleAuth, store, auth, plugin, provider, promoted, navigations, settings, settingsRequests };
}

test('a Google provider disabled in Supabase fails in the app before any redirect or account chooser', async () => {
  for (const native of [false, true]) {
    const { api, plugin, navigations, settings, settingsRequests, store } = harness(native);
    let chooserOpened = false;
    plugin.chooseAccount = async () => { chooserOpened = true; return { idToken: 'credential' }; };
    settings.external = { email: true, google: false };
    await assert.rejects(api.continueWithGoogle(), /Google sign-in is unavailable/);
    settings.external = { email: true, google: true };
    settings.ok = false;
    await assert.rejects(api.continueWithGoogle(), /Google sign-in is unavailable/);
    assert.deepEqual(settingsRequests.map(request => ({ ...request })), [
      { url: 'https://test.supabase.co/auth/v1/settings', apikey: 'test' },
      { url: 'https://test.supabase.co/auth/v1/settings', apikey: 'test' },
    ]);
    assert.equal(navigations.length, 0);
    assert.equal(chooserOpened, false);
    assert.equal(store.size, 0);
  }
});

test('web Google sign-in returns under the app subpath, promotes only the Supabase session and consumes the pending attempt', async () => {
  const { api, promoted, store, navigations } = harness();
  await api.continueWithGoogle();
  assert.match(navigations[0], /\/authorize$/);
  assert.equal(promoted.length, 0);
  assert.equal(await api.completeGoogleWebReturn(returnUrl), './?delete-account');
  assert.equal(store.size, 0);
  assert.equal(JSON.stringify(promoted), JSON.stringify([{ access_token: 'aal1', refresh_token: 'refresh' }]));
  await assert.rejects(api.completeGoogleWebReturn(returnUrl), /not completed/);
  assert.equal(promoted.length, 1);
});

test('cancelled Google callbacks, rejected exchanges and unconfirmed sessions do not replace the app session', async () => {
  const { api, provider, promoted } = harness();
  await api.continueWithGoogle();
  await assert.rejects(api.completeGoogleWebReturn(new URL('#error=access_denied', returnUrl)), /not completed/);
  await api.continueWithGoogle();
  provider.exchangeCodeForSession = async () => ({ data: { session: null, user: null }, error: {} });
  await assert.rejects(api.completeGoogleWebReturn(returnUrl), /not completed/);
  await api.continueWithGoogle();
  provider.exchangeCodeForSession = async () => ({ ...grant, data: { ...grant.data, session: {
    ...session, user: { ...user, email_confirmed_at: null },
  } } });
  await assert.rejects(api.completeGoogleWebReturn(returnUrl), /unavailable/);
  assert.equal(promoted.length, 0);
});

test('Android verifies the nonce-bound credential remotely, retains the MFA step and handles chooser cancellation', async () => {
  const { api, promoted, plugin, auth } = harness(true);
  const signedIn = await api.continueWithGoogle();
  assert.ok(sessionNeedsTwoStep(signedIn?.session));
  assert.equal(promoted.length, 1);
  auth.getSession = async () => ({ data: { session: { ...session, user: { ...user, id: 'another' } } }, error: null });
  await assert.rejects(api.continueWithGoogle(), /switching accounts/);
  plugin.chooseAccount = async () => { throw { code: 'CANCELLED' }; };
  await assert.rejects(api.continueWithGoogle(), /cancelled/);
  assert.equal(promoted.length, 1);
});
