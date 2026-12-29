import { Capacitor, registerPlugin } from '@capacitor/core';
import { createClient, type Session } from '@supabase/supabase-js';
import { getSupabaseClient, isConfirmedEmailUser } from './supabaseClient';

const clientId = import.meta.env?.VITE_GOOGLE_WEB_CLIENT_ID?.trim() || '';
export const googleSignInEnabled = /^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId);
const unavailable = 'Google sign-in is unavailable. Try again or use email instead.';
const interrupted = 'Google sign-in was not completed. Return to MINARTH and try again.';
const storageKey = 'minarth-google-pkce';
const verifierKey = `${storageKey}-code-verifier`;
const deleteIntent = 'minarth-google-delete-account';
const google = registerPlugin<{
  chooseAccount(options: { clientId: string; nonce: string }): Promise<{ idToken: string }>;
  clearCredentialState(): Promise<void>;
}>('MinarthGoogle');

export async function clearGoogleCredentialState() {
  if (googleSignInEnabled && Capacitor.getPlatform() === 'android') await google.clearCredentialState();
}

function providerClient(web: boolean) {
  const env = import.meta.env;
  if (!googleSignInEnabled || !env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) throw new Error(unavailable);
  // Only the SDK's PKCE verifier may survive the web round trip, in the initiating tab.
  // Do not save Google tokens or change the main client's existing email-recovery flow.
  return createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, { auth: {
    flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false, persistSession: web,
    storageKey,
    storage: web ? {
      getItem: key => key === verifierKey ? sessionStorage.getItem(key) : null,
      setItem: (key, value) => { if (key === verifierKey) sessionStorage.setItem(key, value); },
      removeItem: key => { if (key === verifierKey) sessionStorage.removeItem(key); },
    } : undefined,
  } });
}

async function admitSession(session: Session | null) {
  const main = getSupabaseClient();
  if (!main || !session || !isConfirmedEmailUser(session.user)) throw new Error(unavailable);
  const current = await main.auth.getSession();
  if (current.error || (current.data.session && current.data.session.user.id !== session.user.id)) {
    throw new Error('Another sign-in is active. Return to MINARTH and sign out before switching accounts.');
  }
  const result = await main.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (result.error || !result.data.session || !isConfirmedEmailUser(result.data.user)) throw new Error(unavailable);
  return result.data;
}

async function assertGoogleProviderEnabled() {
  const env = import.meta.env;
  let enabled = false;
  try {
    // A disabled provider otherwise surfaces as Supabase's raw JSON error page or a failed Android exchange.
    const response = await fetch(new URL('auth/v1/settings', `${env.VITE_SUPABASE_URL.replace(/\/+$/, '')}/`).href, {
      headers: { apikey: env.VITE_SUPABASE_ANON_KEY }, cache: 'no-store',
    });
    enabled = response.ok && (await response.json())?.external?.google === true;
  } catch { enabled = false; }
  if (!enabled) {
    throw new Error(env.DEV ? `${unavailable} Enable Google in Supabase → Authentication → Sign In / Providers.` : unavailable);
  }
}

export async function continueWithGoogle() {
  if (!googleSignInEnabled || !globalThis.crypto?.subtle) throw new Error(unavailable);
  await assertGoogleProviderEnabled();
  if (!Capacitor.isNativePlatform()) {
    const here = new URL(window.location.href);
    if (here.searchParams.has('delete-account')) sessionStorage.setItem(deleteIntent, '1');
    else sessionStorage.removeItem(deleteIntent);
    const redirectTo = new URL('google-auth.html', here).href;
    const { data, error } = await providerClient(true).auth.signInWithOAuth({
      provider: 'google', options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
    });
    if (error || !data.url) throw new Error(unavailable);
    window.location.assign(data.url);
    return null;
  }
  if (Capacitor.getPlatform() !== 'android') throw new Error(unavailable);
  const nonce = crypto.randomUUID();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce)));
  const hashed = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  const credential = await google.chooseAccount({ clientId, nonce: hashed }).catch((reason: unknown) => {
    throw new Error((reason as { code?: string })?.code === 'CANCELLED' ? 'Google sign-in was cancelled.' : unavailable);
  });
  if (!credential.idToken) throw new Error(unavailable);
  const { data, error } = await providerClient(false).auth.signInWithIdToken({ provider: 'google', token: credential.idToken, nonce });
  if (error) throw new Error(unavailable);
  return admitSession(data.session);
}

export async function completeGoogleWebReturn(url: URL) {
  try {
    const code = url.searchParams.get('code');
    if (!code || url.searchParams.has('error') || url.hash || !sessionStorage.getItem(verifierKey)) throw new Error(interrupted);
    const { data, error } = await providerClient(true).auth.exchangeCodeForSession(code);
    if (error) throw new Error(interrupted);
    await admitSession(data.session);
    return sessionStorage.getItem(deleteIntent) === '1' ? './?delete-account' : './';
  } finally {
    sessionStorage.removeItem(verifierKey);
    sessionStorage.removeItem(deleteIntent);
  }
}
