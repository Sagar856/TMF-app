import { createClient, SupabaseClient, AuthChangeEvent, Session } from '@supabase/supabase-js';
import { Transaction, Category, FinancialAccount, InvestmentRecord, LoanRecord } from '../types/finance';
import { CloudSettings, parseCloudSettings } from '../utils/cloudSettings';
import { isStrongPassword } from '../utils/passwordPolicy';
import { isValidRegistrationEmail } from '../utils/authEmail';
import { Capacitor } from '@capacitor/core';
import { parseTransactionSyncRevisions } from '../utils/transactionSync';
import { applyTransactionToAccounts } from '../utils/paymentTransaction';
import { readFinancialEpoch } from '../utils/financialState';
import { safeGetItem } from '../utils/storage';
import { isTotpCode, normalizeTotpCode, sessionNeedsTwoStep, twoStepErrorMessage } from '../utils/twoStep';

let supabaseInstance: SupabaseClient | null = null;
let clientInitAttempted = false;

function isValidHttpUrl(stringUrl?: string): boolean {
  if (!stringUrl || typeof stringUrl !== 'string') return false;
  const trimmed = stringUrl.trim();
  if (
    !trimmed ||
    trimmed === 'undefined' ||
    trimmed === 'null' ||
    trimmed.includes('YOUR_SUPABASE') ||
    trimmed.includes('example.supabase.co')
  ) {
    return false;
  }
  try {
    const url = new URL(trimmed);
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function isNetworkOrFetchError(err: unknown): boolean {
  if (!err) return false;
  const msg = typeof err === 'object' && err !== null && 'message' in err
    ? String((err as { message: unknown }).message).toLowerCase()
    : String(err).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('abort') ||
    msg.includes('timeout') ||
    msg.includes('load failed') ||
    msg.includes('err_name_not_resolved') ||
    msg.includes('err_connection_refused') ||
    msg.includes('typeerror: failed to fetch')
  );
}

// This is a shared, single-project multi-tenant backend: every user of this
// app talks to the SAME Supabase project (URL + anon key baked in at build
// time via VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — see .env.example and
// the GitHub Actions build workflows). Users never see or configure these
// credentials themselves; per-user data isolation is enforced entirely by
// Postgres Row Level Security (see supabase_schema.sql) keyed off each
// authenticated user's real Supabase Auth session, not by which URL/key they
// typed in. There is intentionally no per-user override anymore.
export function getSupabaseClient(): SupabaseClient | null {
  if (supabaseInstance) return supabaseInstance;
  if (clientInitAttempted) return null; // avoid retrying createClient on every call when misconfigured

  const metaEnv = (import.meta as unknown as { env?: Record<string, string> }).env || {};
  const rawBackendUrl = metaEnv.VITE_SUPABASE_URL?.trim();
  const supabaseKey = metaEnv.VITE_SUPABASE_ANON_KEY?.trim();

  clientInitAttempted = true;

  if (!isValidHttpUrl(rawBackendUrl) || !supabaseKey || supabaseKey === 'undefined' || supabaseKey === 'null' || supabaseKey.includes('YOUR_SUPABASE')) {
    console.warn('Cloud sync is disabled: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not configured or invalid.');
    return null;
  }

  try {
    supabaseInstance = createClient(rawBackendUrl!, supabaseKey);
  } catch (err) {
    console.warn('Failed to initialize Supabase client:', err);
    return null;
  }

  return supabaseInstance;
}

/** Whether this build has a shared backend configured at all (env vars present). */
export function isCloudBackendConfigured(): boolean {
  return Boolean(getSupabaseClient());
}

// Single source of truth for the redirect URL used by both sign-up email
// confirmation and password-reset emails. Supabase only allows redirecting
// to URLs explicitly whitelisted in Authentication -> URL Configuration ->
// Redirect URLs — if this exact URL (or a wildcard pattern matching it,
// e.g. "https://you.example.com/**") isn't in that list, clicking the link
// in the email shows Supabase's own "requested path is invalid" error page.
// This cannot be fixed from app code; it's exposed here so the UI can show
// the user the exact value to paste into their Supabase dashboard.
export function getAuthRedirectUrl(): string {
  const baseUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.BASE_URL || '/';
  return `${window.location.origin}${baseUrl}`;
}

/** Lightweight reachability check used for the sync-status indicator. */
export async function checkBackendReachable(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from('transactions').select('count', { count: 'exact', head: true });
    // PGRST116 ("no rows") or any RLS-related empty result still means the
    // backend itself is reachable and responding.
    return !error || error.code === 'PGRST116';
  } catch {
    return false;
  }
}

// ===============================================
// SUPABASE AUTHENTICATION HELPERS
// ===============================================

export function isConfirmedEmailUser(user: Session['user'] | null | undefined): boolean {
  return Boolean(user?.email && user.email_confirmed_at);
}

function checkedCaptcha(value: string) {
  if (!value || typeof value !== 'string' || value.length > 2048) throw new Error('Complete the security check and try again.');
  return value;
}

function checkEmailRequest(error: { code?: string } | null) {
  if (!error || ['user_already_exists', 'email_exists', 'user_not_found', 'over_email_send_rate_limit'].includes(error.code ?? '')) return;
  if (error.code === 'captcha_failed') throw new Error('Security check expired. Complete a fresh check and retry.');
  throw new Error('Email request unavailable. Wait a minute before trying again.');
}

/** A non-persistent client whose sign-ins never publish auth events to the application's session. */
function createTransientAuthClient(purpose: string) {
  const env = import.meta.env;
  if (!getSupabaseClient()) throw new Error('Cloud backend is not configured for this build');
  return createClient(env.VITE_SUPABASE_URL.trim(), env.VITE_SUPABASE_ANON_KEY.trim(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `tmf-${purpose}-${crypto.randomUUID()}` },
  });
}

/** Signup verification must not publish SIGNED_IN to the application's persistent client. */
export function createEmailRegistration() {
  const client = createTransientAuthClient('registration');
  let requestedEmail = '';
  let verifiedEmail = '';
  let revision = 0;
  return {
    reset() {
      revision++;
      requestedEmail = '';
      verifiedEmail = '';
    },
    async sendCode(email: string, captchaToken: string) {
      const request = ++revision;
      verifiedEmail = '';
      requestedEmail = '';
      const normalized = email.trim().toLowerCase();
      if (!isValidRegistrationEmail(normalized)) {
        throw new Error('Enter a valid email address first.');
      }
      // Registration is NOT passwordless sign-in to an existing account. Never
      // expose or persist the temporary credential; only mailbox proof unlocks setup.
      const { data, error } = await client.auth.signUp({ email: normalized, password: `aA1!${crypto.randomUUID()}`,
        options: { captchaToken: checkedCaptcha(captchaToken) } });
      checkEmailRequest(error);
      if (data?.session) throw new Error('Registration unavailable: email confirmation must be enabled.');
      if (request !== revision) throw new Error('Email changed. Request a new code.');
      requestedEmail = normalized;
    },
    async verifyCode(email: string, token: string) {
      const normalized = email.trim().toLowerCase();
      if (!requestedEmail || requestedEmail !== normalized) throw new Error('Request a code for this email first.');
      if (!/^\d{6,10}$/.test(token)) throw new Error('Enter the numeric code from your email.');
      const request = revision;
      const { data, error } = await client.auth.verifyOtp({ email: normalized, token, type: 'signup' });
      if (error) throw error;
      if (request !== revision || requestedEmail !== normalized) throw new Error('Email changed. Request a new code.');
      if (!data.session || !isConfirmedEmailUser(data.user) || data.user?.email?.toLowerCase() !== normalized) {
        throw new Error('A verified email session is required.');
      }
      verifiedEmail = normalized;
    },
    async complete(email: string, password: string, fullName: string) {
      const normalized = email.trim().toLowerCase();
      if (verifiedEmail !== normalized || !verifiedEmail) throw new Error('Verify your email before creating an account.');
      if (!isStrongPassword(password)) throw new Error('Complete all password requirements.');
      const request = revision;
      const { data: { user }, error: userError } = await client.auth.getUser();
      if (userError) throw userError;
      if (request !== revision || !isConfirmedEmailUser(user) || user?.email?.toLowerCase() !== normalized) {
        throw new Error('Email verification expired. Request a new code.');
      }
      const { error } = await client.auth.updateUser({ password, data: { full_name: fullName } });
      if (error) throw error;
      if (request !== revision) throw new Error('Email changed. Request a new code.');
      // Promote only the verified transient session, never replay a CAPTCHA in a
      // second password grant. The persistent client must not see SIGNED_IN earlier.
      const { data: { session } } = await client.auth.getSession();
      if (request !== revision || !session || session.user.id !== user.id ||
          !isConfirmedEmailUser(session.user) || session.user.email?.toLowerCase() !== normalized) {
        throw new Error('Email verification expired. Sign in to continue.');
      }
      const { data, error: sessionError } = await getSupabaseClient()!.auth.setSession({
        access_token: session.access_token, refresh_token: session.refresh_token,
      });
      if (sessionError || !data.session || !data.user) throw new Error('Password saved. Sign in to continue.');
      requestedEmail = '';
      verifiedEmail = '';
      return data;
    },
  };
}

export async function deleteUserAccount(): Promise<{ warning?: string }> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Cloud backend is not configured for this build');
  const { error } = await client.rpc('delete_own_account');
  if (error) throw new Error(`Account deletion failed: ${error.message}`);
  try {
    const { error: signOutError } = await client.auth.signOut({ scope: 'local' });
    if (signOutError) return { warning: `Account deleted, but local sign-out failed: ${signOutError.message}. Restart the app.` };
  } catch (reason) {
    return { warning: `Account deleted, but local sign-out failed: ${reason instanceof Error ? reason.message : 'Unknown error'}. Restart the app.` };
  }
  return {};
}

export async function signInUser(email: string, pass: string, captchaToken: string) {
  const client = getSupabaseClient();
  if (!client) throw new Error("Cloud backend is not configured for this build");

  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: pass,
    options: { captchaToken: checkedCaptcha(captchaToken) },
  });

  if (error) throw new Error(error.code === 'captcha_failed' ? 'Complete a fresh security check and retry.' :
    'Could not sign in. Check your credentials or try again later.');
  if (!data.session || !isConfirmedEmailUser(data.user)) {
    const { error: signOutError } = await client.auth.signOut({ scope: 'local' });
    if (signOutError) throw new Error(`Email verification is required; could not clear the rejected session: ${signOutError.message}`);
    throw new Error('Verify your email before signing in.');
  }
  return data;
}

export async function signOutUser() {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

export async function getCurrentUserSession() {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session && isConfirmedEmailUser(data.session.user) ? data.session : null;
}

// Sends a real password-reset email via Supabase Auth. The link redirects
// back to the app; Supabase appends a recovery token to the URL which
// triggers a PASSWORD_RECOVERY auth event (see subscribeToAuthChanges below).
//
// IMPORTANT: Supabase only allows redirecting to URLs that are explicitly
// whitelisted in your project's Authentication -> URL Configuration ->
// Redirect URLs list. If that list doesn't contain this exact origin (e.g.
// your Netlify/GitHub Pages URL, or http://localhost:3000 while developing),
// Supabase's Auth server rejects the request with "requested path is
// invalid" — this is a Supabase project setting, not something fixable from
// the app itself. See the README for the exact URL to add.
export async function sendPasswordResetEmail(email: string, captchaToken: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Cloud backend is not configured for this build');

  // Native recovery uses a code entered in-app, not a https://localhost link.
  const redirectTo = Capacitor.isNativePlatform() ? undefined : getAuthRedirectUrl();

  const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    ...(redirectTo ? { redirectTo } : {}), captchaToken: checkedCaptcha(captchaToken),
  });
  checkEmailRequest(error);
}

export async function verifyPasswordRecoveryCode(email: string, token: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Cloud backend is not configured for this build');
  if (!/^\d{6,10}$/.test(token)) throw new Error('Enter the numeric recovery code from your email.');
  const { data, error } = await client.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'recovery' });
  if (error) throw error;
  if (!data.session || !isConfirmedEmailUser(data.user)) {
    const { error: signOutError } = await client.auth.signOut({ scope: 'local' });
    if (signOutError) throw new Error(`Recovery failed; could not clear the rejected session: ${signOutError.message}`);
    throw new Error('Password recovery did not establish a verified session.');
  }
}

// Updates the password for the currently authenticated session. Must be
// called after a PASSWORD_RECOVERY event has established a recovery session.
export async function updatePassword(newPassword: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Cloud backend is not configured for this build');
  if (!isStrongPassword(newPassword)) throw new Error('Complete all password requirements.');

  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw error;
  await signOutUser();
}

export class TwoStepCodeRequiredError extends Error {
  constructor() { super('Enter the 6-digit code from your authenticator app.'); }
}

/**
 * Re-checks the current password (and authenticator code when two-step is on)
 * on a fresh transient session, then changes the password and signs out
 * everywhere. Signing in on the app's own client would replace its aal2
 * session with an aal1 one and lock the account behind the two-step gate.
 */
export async function changeAccountPassword(email: string, currentPassword: string, newPassword: string, captchaToken: string, authenticatorCode = ''): Promise<void> {
  if (!isStrongPassword(newPassword)) throw new Error('Complete all password requirements.');
  const client = createTransientAuthClient('reauth');
  const { data, error } = await client.auth.signInWithPassword({
    email, password: currentPassword, options: { captchaToken: checkedCaptcha(captchaToken) },
  });
  if (error || !data.session) {
    throw new Error(error?.code === 'captcha_failed' ? 'Complete a fresh security check and retry.' : 'Current password is incorrect, or sign-in is unavailable right now.');
  }
  try {
    if (sessionNeedsTwoStep(data.session)) {
      const code = normalizeTotpCode(authenticatorCode);
      if (!isTotpCode(code)) throw new TwoStepCodeRequiredError();
      const factorId = data.session.user.factors?.find(factor => factor.factor_type === 'totp' && factor.status === 'verified')?.id;
      if (!factorId) throw twoStepError(null);
      const { error: verifyError } = await client.auth.mfa.challengeAndVerify({ factorId, code });
      if (verifyError) throw twoStepError(verifyError);
    }
    const { error: updateError } = await client.auth.updateUser({ password: newPassword });
    if (updateError) throw updateError;
  } catch (reason) {
    await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
    throw reason;
  }
  await signOutUser();
}

// Subscribes to Supabase auth state changes (e.g. to detect password-recovery
// redirects). Returns an unsubscribe function.
export function subscribeToAuthChanges(
  callback: (event: AuthChangeEvent, session: Session | null) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const { data } = client.auth.onAuthStateChange(callback);
  return () => data.subscription.unsubscribe();
}

// ===============================================
// TWO-STEP VERIFICATION (authenticator app / TOTP)
// ===============================================
// Opt-in. Once a factor is verified, RLS (public.mfa_satisfied in
// supabase_mfa.sql) rejects every financial read/write until the session is
// upgraded to aal2, so these helpers are a UX layer over a server-side rule.
// Never log or persist the enrolment secret.

export interface TotpEnrollment { factorId: string; qrCode: string; secret: string; uri: string }

function mfaClient() {
  const client = getSupabaseClient();
  if (!client) throw new Error('Cloud backend is not configured for this build');
  return client.auth.mfa;
}

function twoStepError(error: { code?: string; status?: number } | null | undefined): Error {
  return new Error(twoStepErrorMessage(error));
}

async function listTwoStepFactors() {
  const { data, error } = await mfaClient().listFactors();
  if (error || !data) throw twoStepError(error);
  return data;
}

async function verifiedTotpFactorId(): Promise<string> {
  const factorId = (await listTwoStepFactors()).totp[0]?.id;
  if (!factorId) throw new Error('Two-step verification is not set up for this account.');
  return factorId;
}

export async function getTwoStepStatus(): Promise<{ enabled: boolean }> {
  return { enabled: (await listTwoStepFactors()).totp.length > 0 };
}

export async function startTotpEnrollment(): Promise<TotpEnrollment> {
  const mfa = mfaClient();
  const factors = await listTwoStepFactors();
  if (factors.totp.length) throw new Error('Two-step verification is already on.');
  // An abandoned setup leaves an unverified factor whose friendly name would conflict.
  for (const stale of factors.all.filter(factor => factor.factor_type === 'totp' && factor.status !== 'verified')) {
    const { error } = await mfa.unenroll({ factorId: stale.id });
    if (error) throw twoStepError(error);
  }
  const { data, error } = await mfa.enroll({ factorType: 'totp', issuer: 'MINARTH', friendlyName: 'Authenticator app' });
  if (error || !data) throw twoStepError(error);
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri };
}

/** Confirms a new factor; the session is upgraded to aal2 and MFA_CHALLENGE_VERIFIED is emitted. */
export async function confirmTotpEnrollment(factorId: string, code: string): Promise<void> {
  const normalized = normalizeTotpCode(code);
  if (!isTotpCode(normalized)) throw new Error('Enter the 6-digit code from your authenticator app.');
  const { error } = await mfaClient().challengeAndVerify({ factorId, code: normalized });
  if (error) throw twoStepError(error);
}

export async function cancelTotpEnrollment(factorId: string): Promise<void> {
  const { error } = await mfaClient().unenroll({ factorId });
  if (error) throw twoStepError(error);
}

/** Upgrades the current session to aal2 with the account's authenticator code. */
export async function verifyTwoStepCode(code: string) {
  const normalized = normalizeTotpCode(code);
  if (!isTotpCode(normalized)) throw new Error('Enter the 6-digit code from your authenticator app.');
  const { data, error } = await mfaClient().challengeAndVerify({ factorId: await verifiedTotpFactorId(), code: normalized });
  if (error || !data) throw twoStepError(error);
  return data.user;
}

/** Auth requires an aal2 session to remove a verified factor, so the code is checked first. */
export async function disableTwoStep(code: string): Promise<void> {
  const factorId = await verifiedTotpFactorId();
  const normalized = normalizeTotpCode(code);
  if (!isTotpCode(normalized)) throw new Error('Enter the 6-digit code from your authenticator app.');
  const mfa = mfaClient();
  const { error: verifyError } = await mfa.challengeAndVerify({ factorId, code: normalized });
  if (verifyError) throw twoStepError(verifyError);
  const { error } = await mfa.unenroll({ factorId });
  if (error) throw twoStepError(error);
}

/** Abandons a half-finished (aal1) sign-in on this device only. */
export async function cancelTwoStepSignIn(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.auth.signOut({ scope: 'local' });
  if (error) throw new Error('Could not sign out. Check your connection and try again.');
}

/** Takes the auth lock: never await this inside an onAuthStateChange callback. */
export async function isTwoStepPending(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { data } = await client.auth.getSession();
  return sessionNeedsTwoStep(data.session);
}

// ===============================================
// DATA SYNC SERVICES FOR REACT COMPONENTS
// ===============================================

// Every sync function used to swallow errors silently (`catch { return false }`
// with no logging), which is exactly why "adding a record doesn't show up in
// the backend" was invisible/undiagnosable. All sync functions now return a
// SyncResult with the real Postgres/PostgREST error message, and always log
// it, so failures (RLS rejection, missing table, bad column, network error…)
// are actually surfaced instead of disappearing.
export interface SyncResult {
  success: boolean;
  error?: string;
  /** Non-fatal: the write succeeded but some columns were skipped because the cloud schema is outdated. */
  warning?: string;
  /** True when the error/warning is caused by the deployed Supabase schema missing columns from supabase_schema.sql. */
  schemaOutdated?: boolean;
  transactionRevisions?: Record<string, number>;
  accountRevisions?: Record<string, number>;
  financialEpoch?: number;
  /** Transaction RPC rejected a stale revision; callers must not overwrite the newer cloud row. */
  conflict?: boolean;
}

export const SCHEMA_OUTDATED_HINT =
  'Run the latest supabase_schema.sql in your Supabase SQL Editor to update the cloud schema.';

export async function syncSettingsToSupabase(payload: CloudSettings): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Cloud backend is not configured.' };
  try {
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return { success: false, error: authError?.message || 'Sign in to sync settings.' };
    const { error } = await client.from('user_preferences').upsert({
      user_id: user.id,
      preferences: parseCloudSettings(payload),
    }, { onConflict: 'user_id' });
    if (error) throw error;
    return { success: true };
  } catch (error) {
    const result = syncError('settings', error);
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    if (code === 'PGRST205' || code === '42P01' || code === 'PGRST204') {
      return { ...result, error: `${result.error} ${SCHEMA_OUTDATED_HINT}`, schemaOutdated: true };
    }
    return result;
  }
}

export async function fetchSettingsFromSupabase(): Promise<CloudSettings | null> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Cloud backend is not configured.');
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) throw new Error(authError?.message || 'Sign in to load settings.');
  const { data, error } = await client.from('user_preferences').select('preferences').eq('user_id', user.id).maybeSingle();
  if (error) throw new Error(`Could not load settings: ${error.message}. ${SCHEMA_OUTDATED_HINT}`);
  return data ? parseCloudSettings(data.preferences) : null;
}

// PostgREST reports an unknown column as PGRST204:
// "Could not find the 'ref_number' column of 'transactions' in the schema cache".
// Postgres itself (e.g. when a *filter* references the column) reports 42703:
// "column transactions.deleted_at does not exist".
function extractMissingColumn(err: unknown): string | null {
  const e = err as { code?: string; message?: string } | null;
  const message = e?.message || '';
  const match = /could not find the '([^']+)' column/i.exec(message);
  if (match) return match[1];
  const pgMatch = /column (?:[\w"]+\.)?"?([\w]+)"? does not exist/i.exec(message);
  if (pgMatch) return pgMatch[1];
  if (e?.code === 'PGRST204' || e?.code === '42703') {
    const alt = /'([^']+)'/.exec(message);
    return alt ? alt[1] : null;
  }
  return null;
}

type UpsertRow = Record<string, unknown>;

/** Minimal shape of the PostgREST builder we rely on (keeps the helper testable without a live client). */
export interface UpsertClientLike {
  from(table: string): {
    upsert(rows: UpsertRow[], options: { onConflict: string }): PromiseLike<{ error: { code?: string; message?: string } | null }>;
  };
}

// Upserts rows and, when the live schema lacks a column the app now writes,
// strips that column and retries so a stale cloud schema degrades to a
// warning instead of blocking every sync of the whole collection.
export async function upsertWithSchemaFallback(
  client: UpsertClientLike,
  table: string,
  rows: UpsertRow[],
  context: string
): Promise<SyncResult> {
  const skipped: string[] = [];
  let currentRows = rows;
  // Bounded retry loop: each pass can remove at most one missing column.
  for (let attempt = 0; attempt < 6; attempt++) {
    const { error } = await client.from(table).upsert(currentRows, { onConflict: 'user_id,id' });
    if (!error) {
      if (skipped.length === 0) return { success: true };
      const warning = `Cloud schema is outdated: ${skipped.join(', ')} not synced for ${context}. ${SCHEMA_OUTDATED_HINT}`;
      console.warn(`Supabase sync warning [${context}]:`, warning);
      return { success: true, warning, schemaOutdated: true };
    }
    const missing = extractMissingColumn(error);
    if (!missing || skipped.includes(missing) || missing === 'id' || missing === 'user_id') {
      const result = syncError(context, error);
      return missing ? { ...result, schemaOutdated: true, error: `${result.error}. ${SCHEMA_OUTDATED_HINT}` } : result;
    }
    skipped.push(missing);
    currentRows = currentRows.map((row) => {
      const { [missing]: _dropped, ...rest } = row;
      return rest;
    });
  }
  return { success: false, error: `Could not sync ${context}: too many missing columns. ${SCHEMA_OUTDATED_HINT}`, schemaOutdated: true };
}

function syncError(context: string, err: unknown): SyncResult {
  const message = (err as { message?: string })?.message || String(err);
  if (isNetworkOrFetchError(err) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    console.warn(`Supabase sync offline/unreachable [${context}]: Cloud backend unreachable. Changes are saved locally.`);
    return { success: false, error: 'Cloud offline or unreachable. Changes saved in local storage.' };
  }
  console.warn(`Supabase sync issue [${context}]:`, message);
  return { success: false, error: message };
}

type SyncTable = 'transactions' | 'categories' | 'financial_accounts' | 'investments' | 'loans';

function isMissingColumnError(err: unknown, column: string): boolean {
  const missing = extractMissingColumn(err);
  return missing === column;
}

/**
 * Soft-deletes rows by stamping `deleted_at` (a tombstone every device will
 * see on its next fetch). Falls back to a hard delete when the live schema
 * predates the tombstone column. Always scoped to the signed-in user as
 * defense in depth alongside RLS.
 */
async function deleteRows(table: SyncTable, ids: string[], context: string): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };
  if (ids.length === 0) return { success: true };

  try {
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { success: false, error: 'Not signed in' };

    const now = new Date().toISOString();
    if (tombstoneColumnSupported !== false) {
      const soft = await client
        .from(table)
        .update({ deleted_at: now })
        .eq('user_id', user.id)
        .in('id', ids);
      if (!soft.error) {
        tombstoneColumnSupported = true;
        return { success: true };
      }
      if (!isMissingColumnError(soft.error, 'deleted_at')) return syncError(context, soft.error);
      tombstoneColumnSupported = false;
    }

    const hard = await client.from(table).delete().eq('user_id', user.id).in('id', ids);
    if (hard.error) return syncError(context, hard.error);
    return { success: true, warning: `Cloud schema is outdated: deletions are not tombstoned for ${table}. ${SCHEMA_OUTDATED_HINT}`, schemaOutdated: true };
  } catch (err) {
    return syncError(context, err);
  }
}

/**
 * Fetches live rows (tombstones excluded). On schemas without `deleted_at`
 * the plain select is used instead. Rows are untyped (`any`) exactly like the
 * previous `select('*')` calls so the per-table mappers keep working.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = any;
interface SelectResult {
  data: AnyRow[] | null;
  error: { message?: string; code?: string } | null;
}

// Remembered per session so an old schema isn't probed on every fetch/delete.
let tombstoneColumnSupported: boolean | null = null;

async function selectLiveRows(table: SyncTable, orderBy?: { column: string; ascending: boolean }): Promise<SelectResult> {
  const client = getSupabaseClient();
  if (!client) return { data: null, error: null };
  if (tombstoneColumnSupported !== false) {
    let query = client.from(table).select('*').is('deleted_at', null);
    if (orderBy) query = query.order(orderBy.column, { ascending: orderBy.ascending });
    const first = await query;
    if (!first.error) {
      tombstoneColumnSupported = true;
      return { data: first.data as AnyRow[], error: null };
    }
    if (!isMissingColumnError(first.error, 'deleted_at')) return { data: null, error: first.error };
    tombstoneColumnSupported = false;
  }
  let fallback = client.from(table).select('*');
  if (orderBy) fallback = fallback.order(orderBy.column, { ascending: orderBy.ascending });
  const second = await fallback;
  return { data: (second.data as AnyRow[] | null) ?? null, error: second.error };
}

export interface CloudTombstones {
  transactions: string[];
  accounts: string[];
  categories: string[];
  investments: string[];
  loans: string[];
}

/** IDs deleted on any device. Empty arrays when the schema has no tombstones yet. */
export async function fetchCloudTombstones(): Promise<CloudTombstones> {
  const empty: CloudTombstones = { transactions: [], accounts: [], categories: [], investments: [], loans: [] };
  const client = getSupabaseClient();
  if (!client || tombstoneColumnSupported === false) return empty;
  const tables: Array<[keyof CloudTombstones, SyncTable]> = [
    ['transactions', 'transactions'],
    ['accounts', 'financial_accounts'],
    ['categories', 'categories'],
    ['investments', 'investments'],
    ['loans', 'loans'],
  ];
  const results = await Promise.all(
    tables.map(async ([key, table]) => {
      try {
        const { data, error } = await client.from(table).select('id').not('deleted_at', 'is', null);
        if (error || !data) return [key, []] as const;
        return [key, (data as { id: string }[]).map((r) => r.id)] as const;
      } catch {
        return [key, []] as const;
      }
    })
  );
  return results.reduce<CloudTombstones>((acc, [key, ids]) => ({ ...acc, [key]: ids }), empty);
}

function transactionSyncRows(transactions: Transaction[], userId: string) {
  return transactions.map((t) => ({
      id: t.id,
      user_id: userId,
      title: t.title,
      amount: t.amount,
      type: t.type,
      category: t.category,
      subcategory: t.subcategory,
      date: t.date,
      time: t.time || '00:00',
      location: t.location || null,
      source: t.source || 'Manual',
      raw_text: t.rawText || null,
      payee_or_payer: t.payeeOrPayer || null,
      payment_method: t.paymentMethod || null,
      note: t.note || null,
      ref_number: t.refNumber || null,
      kind: t.kind || null,
      account_id: t.accountId || null,
      to_account_id: t.toAccountId || null,
      sync_revision: t.syncRevision ?? null,
      category_origin: t.categoryOrigin || 'unknown',
  }));
}

// Metadata-only transaction writes; money movements use syncFinancialStateToSupabase.
export async function syncTransactionsToSupabase(transactions: Transaction[], expectedUser = safeGetItem('tmf_cache_owner')): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };
  const { data: { user } } = await client.auth.getUser();
  if (!user || !expectedUser || user.id !== expectedUser) {
    return { success: false, error: 'Account changed. Reload before syncing transaction categories.' };
  }
  try {
    const rows = transactionSyncRows(transactions, user.id);
    const { data, error } = await client.rpc('sync_transactions', { p_transactions: rows });
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        return {
          success: false,
          schemaOutdated: true,
          error: 'Transaction sync is unavailable. Do not deploy the transaction-sync migration yet; it requires further balance-safety validation.',
        };
      }
      if (error.code === '40001') {
        return {
          success: false,
          conflict: true,
          error: 'A transaction changed or was deleted on another device. Reload to view the cloud version, then reapply your edit if needed.',
        };
      }
      return syncError('transactions', error);
    }

    const transactionRevisions = parseTransactionSyncRevisions(data, transactions.map(transaction => transaction.id));
    if (!transactionRevisions) {
      return { success: false, error: 'The transaction sync service returned an invalid or incomplete response.' };
    }
    return { success: true, transactionRevisions };
  } catch (err) {
    return syncError('transactions', err);
  }
}

export async function deleteMultipleTransactionsFromSupabase(
  transactions: Transaction[], accounts: FinancialAccount[], retainedTransactions: Transaction[],
  expectedEpoch = readFinancialEpoch(), expectedUser = safeGetItem('tmf_cache_owner'),
): Promise<SyncResult> {
  if (transactions.length === 0) return { success: true };
  if (!accounts || !retainedTransactions) {
    return { success: false, error: 'Transaction deletion requires the current financial snapshot. Reload and retry.' };
  }
  const nextAccounts = transactions.reduce((current, transaction) => applyTransactionToAccounts(current, transaction, -1), accounts);
  return syncFinancialStateToSupabase(retainedTransactions, nextAccounts, transactions, expectedEpoch, expectedUser);
}

export async function fetchTransactionsFromSupabase(): Promise<Transaction[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await selectLiveRows('transactions', { column: 'date', ascending: false });
    if (error) {
      if (isNetworkOrFetchError(error)) {
        console.warn('Supabase fetch [transactions]: Cloud backend is currently offline. Using local data.');
      } else {
        console.warn('Supabase fetch issue [transactions]:', error.message || error);
      }
      return null;
    }
    if (!data) return null;

    return data.map(transactionFromRow);
  } catch (err) {
    if (isNetworkOrFetchError(err)) {
      console.warn('Supabase fetch [transactions]: Network unreachable. Using local data.');
    } else {
      console.warn('Supabase fetch error [transactions]:', err);
    }
    return null;
  }
}

function transactionFromRow(row: AnyRow): Transaction {
  return {
      id: row.id,
      title: row.title,
      amount: Number(row.amount),
      type: row.type,
      category: row.category,
      subcategory: row.subcategory,
      date: row.date,
      time: row.time,
      location: row.location,
      source: row.source,
      rawText: row.raw_text,
      payeeOrPayer: row.payee_or_payer,
      paymentMethod: row.payment_method,
      note: row.note,
      refNumber: row.ref_number || undefined,
      kind: row.kind || undefined,
      accountId: row.account_id || undefined,
      toAccountId: row.to_account_id || undefined,
      syncRevision: Number.isSafeInteger(row.sync_revision) && row.sync_revision > 0 ? row.sync_revision : undefined,
      categoryOrigin: ['eligible', 'unknown', 'user-edited', 'imported', 'rule', 'assistant'].includes(row.category_origin)
        ? row.category_origin
        : 'unknown',
  };
}

// 2. Categories Sync
export async function syncCategoriesToSupabase(categories: Category[]): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };

  const { data: { user } } = await client.auth.getUser();
  if (!user) return { success: false, error: 'Not signed in' };

  try {
    const rows = categories.map((c) => ({
      id: c.id,
      user_id: user.id,
      name: c.name,
      type: c.type,
      icon_name: c.iconName,
      subcategories: c.subcategories || [],
      budget_limit: c.budgetLimit || 0,
    }));

    return upsertWithSchemaFallback(client, 'categories', rows, 'categories');
  } catch (err) {
    return syncError('categories', err);
  }
}

export async function deleteCategoryFromSupabase(id: string): Promise<SyncResult> {
  return deleteRows('categories', [id], 'delete-categorie');
}

export async function fetchCategoriesFromSupabase(): Promise<Category[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await selectLiveRows('categories');
    if (error) {
      if (isNetworkOrFetchError(error)) {
        console.warn('Supabase fetch [categories]: Cloud backend is currently offline. Using local data.');
      } else {
        console.warn('Supabase fetch issue [categories]:', error.message || error);
      }
      return null;
    }
    if (!data) return null;

    return data.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      iconName: row.icon_name,
      subcategories: row.subcategories || [],
      budgetLimit: Number(row.budget_limit || 0),
    }));
  } catch (err) {
    if (isNetworkOrFetchError(err)) {
      console.warn('Supabase fetch [categories]: Network unreachable. Using local data.');
    } else {
      console.warn('Supabase fetch error [categories]:', err);
    }
    return null;
  }
}

// Account projections and ledger writes commit together, with per-account CAS.
export async function syncFinancialStateToSupabase(
  transactions: Transaction[], accounts: FinancialAccount[], deletions: Transaction[] = [], expectedEpoch = readFinancialEpoch(),
  expectedUser = safeGetItem('tmf_cache_owner'),
): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };
  const upload = async (): Promise<SyncResult> => {
    try {
      const { data: { user } } = await client.auth.getUser();
      if (!user || user.id !== expectedUser) return { success: false, error: 'Account changed. Reload before syncing financial records.' };
      const epoch = expectedEpoch;
      if (!epoch) return { success: false, error: 'Load the cloud financial snapshot before syncing changes.' };
      const rows = accounts.map((a) => ({
        id: a.id,
        user_id: user.id,
        name: a.name,
        bank_name: a.bankName,
        type: a.type,
        account_number_last4: a.accountNumberLast4,
        balance: a.balance,
        credit_limit: a.creditLimit || 0,
        approx_monthly_bill: a.approxMonthlyBill || 0,
        due_date: a.dueDate || null,
        card_holder_name: a.cardHolderName || null,
        card_network: a.cardNetwork || null,
        card_color_theme: a.cardColorTheme || 'dark',
        is_default: Boolean(a.isDefault),
        sync_revision: a.syncRevision ?? null,
      }));
      const payload = {
        p_accounts: rows,
        p_transactions: transactionSyncRows(transactions, user.id),
        p_deletions: deletions.map(({ id, syncRevision }) => ({ id, sync_revision: syncRevision ?? null })),
        p_epoch: epoch,
      };
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
      const operationId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      const { data, error } = await client.rpc('sync_financial_state', { ...payload, p_operation_id: operationId, p_expected_user: user.id });
      if (error?.code === 'PGRST202' || error?.code === '42883') {
        return { success: false, schemaOutdated: true, error: 'Atomic financial sync is unavailable. Do not deploy the migrations until the coordinated rollout has been validated.' };
      }
      if (error?.code === '40001') {
        return { success: false, conflict: true, error: 'Financial records changed on another device. Reload the cloud records, then reapply your changes. No part of this batch was saved.' };
      }
      if (error) return syncError('financial-state', error);
      const transactionRevisions = parseTransactionSyncRevisions(data?.transactions, transactions.map(item => item.id));
      const accountRevisions = parseTransactionSyncRevisions(data?.accounts, accounts.map(item => item.id));
      if (!transactionRevisions || !accountRevisions) {
        return { success: false, error: 'The financial sync service returned an invalid response. Retry the same changes to recover the committed result.' };
      }
      return { success: true, transactionRevisions, accountRevisions };
    } catch (err) {
      return syncError('financial_accounts', err);
    }
  };
  return upload();
}

export async function deleteAccountFromSupabase(
  account: FinancialAccount, expectedEpoch = readFinancialEpoch(), expectedUser = safeGetItem('tmf_cache_owner'),
): Promise<SyncResult> {
  return deleteMultipleAccountsFromSupabase([account], expectedEpoch, expectedUser);
}

export async function deleteMultipleAccountsFromSupabase(
  accounts: FinancialAccount[], expectedEpoch = readFinancialEpoch(), expectedUser = safeGetItem('tmf_cache_owner'),
): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };
  try {
    const { data: { user } } = await client.auth.getUser();
    if (!user || user.id !== expectedUser) return { success: false, error: 'Account changed. Reload before deleting financial records.' };
    const epoch = expectedEpoch;
    if (!epoch) return { success: false, error: 'Load the cloud financial snapshot before deleting accounts.' };
    const { error } = await client.rpc('delete_financial_accounts', {
      p_ids: accounts.map(account => ({ id: account.id, sync_revision: account.syncRevision ?? null })),
      p_expected_user: user.id, p_epoch: epoch,
    });
    return error ? syncError('delete-financial-accounts', error) : { success: true };
  } catch (error) {
    return syncError('delete-financial-accounts', error);
  }
}

export async function fetchAccountsFromSupabase(): Promise<FinancialAccount[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await selectLiveRows('financial_accounts');
    if (error) {
      if (isNetworkOrFetchError(error)) {
        console.warn('Supabase fetch [financial_accounts]: Cloud backend is currently offline. Using local data.');
      } else {
        console.warn('Supabase fetch issue [financial_accounts]:', error.message || error);
      }
      return null;
    }
    if (!data) return null;

    return data.map(accountFromRow);
  } catch (err) {
    if (isNetworkOrFetchError(err)) {
      console.warn('Supabase fetch [financial_accounts]: Network unreachable. Using local data.');
    } else {
      console.warn('Supabase fetch error [financial_accounts]:', err);
    }
    return null;
  }
}

function accountFromRow(row: AnyRow): FinancialAccount {
  return {
      id: row.id,
      name: row.name,
      bankName: row.bank_name,
      type: row.type,
      accountNumberLast4: row.account_number_last4,
      balance: Number(row.balance),
      creditLimit: Number(row.credit_limit || 0),
      approxMonthlyBill: Number(row.approx_monthly_bill || 0),
      dueDate: row.due_date,
      cardHolderName: row.card_holder_name,
      cardNetwork: row.card_network,
      cardColorTheme: row.card_color_theme,
      isDefault: Boolean(row.is_default),
      syncRevision: Number.isSafeInteger(row.sync_revision) && row.sync_revision > 0 ? row.sync_revision : undefined,
  };
}

export async function fetchFinancialStateFromSupabase(): Promise<{
  transactions: Transaction[]; accounts: FinancialAccount[]; deletedTransactions: string[]; deletedAccounts: string[]; epoch: number;
}> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const expectedUser = safeGetItem('tmf_cache_owner');
  const { data: { user } } = await client.auth.getUser();
  if (!user || user.id !== expectedUser) throw new Error('Account changed. Reload before loading financial records.');
  const { data, error } = await client.rpc('fetch_financial_state', { p_expected_user: user.id });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') {
      throw new Error('Atomic financial sync is unavailable. The coordinated migration rollout must be validated before deploying this build.');
    }
    throw new Error('Could not load a consistent financial snapshot. Retry when the cloud is reachable.');
  }
  if (!data || !Number.isSafeInteger(data.epoch) || data.epoch < 1
    || !Array.isArray(data.transactions) || !Array.isArray(data.accounts)
    || !Array.isArray(data.deleted_transactions) || !data.deleted_transactions.every((id: unknown) => typeof id === 'string')
    || !Array.isArray(data.deleted_accounts) || !data.deleted_accounts.every((id: unknown) => typeof id === 'string')) {
    throw new Error('The financial sync service returned an invalid snapshot.');
  }
  return {
    transactions: data.transactions.map(transactionFromRow),
    accounts: data.accounts.map(accountFromRow),
    deletedTransactions: data.deleted_transactions,
    deletedAccounts: data.deleted_accounts,
    epoch: data.epoch,
  };
}

// 4. Investments Sync
export async function syncInvestmentsToSupabase(investments: InvestmentRecord[]): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };

  const { data: { user } } = await client.auth.getUser();
  if (!user) return { success: false, error: 'Not signed in' };

  try {
    const rows = investments.map((inv) => ({
      id: inv.id,
      user_id: user.id,
      name: inv.name,
      type: inv.type,
      amount_invested: inv.amountInvested,
      current_value: inv.currentValue,
      returns_percent: inv.returnsPercent,
      date: inv.date,
      monthly_contributions: inv.monthlyContributions || [],
      notes: inv.notes || null,
      details: inv,
    }));

    return upsertWithSchemaFallback(client, 'investments', rows, 'investments');
  } catch (err) {
    return syncError('investments', err);
  }
}

export async function deleteInvestmentFromSupabase(id: string): Promise<SyncResult> {
  return deleteRows('investments', [id], 'delete-investment');
}

export async function deleteMultipleInvestmentsFromSupabase(ids: string[]): Promise<SyncResult> {
  return deleteRows('investments', ids, 'delete-multiple-investments');
}

export async function fetchInvestmentsFromSupabase(): Promise<InvestmentRecord[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await selectLiveRows('investments');
    if (error) {
      if (isNetworkOrFetchError(error)) {
        console.warn('Supabase fetch [investments]: Cloud backend is currently offline. Using local data.');
      } else {
        console.warn('Supabase fetch issue [investments]:', error.message || error);
      }
      return null;
    }
    if (!data) return null;

    return data.map((row) => ({
      ...(row.details ?? {}),
      id: row.id,
      name: row.name,
      type: row.type,
      amountInvested: Number(row.amount_invested),
      currentValue: Number(row.current_value),
      returnsPercent: Number(row.returns_percent),
      date: row.date,
      monthlyContributions: row.monthly_contributions || [],
      notes: row.notes,
    }));
  } catch (err) {
    if (isNetworkOrFetchError(err)) {
      console.warn('Supabase fetch [investments]: Network unreachable. Using local data.');
    } else {
      console.warn('Supabase fetch error [investments]:', err);
    }
    return null;
  }
}

// 5. Loans Sync
export async function syncLoansToSupabase(loans: LoanRecord[]): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };

  const { data: { user } } = await client.auth.getUser();
  if (!user) return { success: false, error: 'Not signed in' };

  try {
    const rows = loans.map((l) => ({
      id: l.id,
      user_id: user.id,
      title: l.title,
      person_or_bank: l.personOrBank,
      type: l.type,
      total_amount: l.totalAmount,
      remaining_amount: l.remainingAmount,
      interest_rate: l.interestRate || 0,
      due_date: l.dueDate || null,
      status: l.status,
      repayments: l.repayments || [],
      notes: l.notes || null,
      details: l,
    }));

    return upsertWithSchemaFallback(client, 'loans', rows, 'loans');
  } catch (err) {
    return syncError('loans', err);
  }
}

export async function deleteLoanFromSupabase(id: string): Promise<SyncResult> {
  return deleteRows('loans', [id], 'delete-loan');
}

export async function deleteMultipleLoansFromSupabase(ids: string[]): Promise<SyncResult> {
  return deleteRows('loans', ids, 'delete-multiple-loans');
}

export async function deleteAllUserDataFromSupabase(expectedUser = safeGetItem('tmf_cache_owner')): Promise<SyncResult> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase is not configured.' };

  try {
    const { data: { user } } = await client.auth.getUser();
    if (!user || user.id !== expectedUser) return { success: false, error: 'Account changed. Reload before resetting financial records.' };
    // Explicit user scope as defense in depth alongside RLS. Hard delete is
    // intentional here: "Reset all data" must also remove tombstones.
    const tables: SyncTable[] = ['categories', 'investments', 'loans'];
    const [transactions, ...results] = await Promise.all([
      client.rpc('reset_financial_state', { p_expected_user: user.id }),
      ...tables.map((table) => client.from(table).delete().eq('user_id', user.id)),
    ]);

    if (transactions.error) return syncError('delete-all-data', transactions.error);
    for (const res of results) {
      if (res.error) {
        return syncError('delete-all-data', res.error);
      }
    }
    // Cross-device payment reviews live in their own migration; a project that
    // has not applied supabase_pending_notifications.sql has nothing to wipe.
    const reviews = await client.from('pending_notifications').delete().eq('user_id', user.id);
    if (reviews.error && reviews.error.code !== 'PGRST205' && reviews.error.code !== '42P01') {
      return syncError('delete-all-data', reviews.error);
    }
    const snapshot = await fetchFinancialStateFromSupabase();
    return { success: true, financialEpoch: snapshot.epoch };
  } catch (err) {
    return syncError('delete-all-data', err);
  }
}

export async function fetchLoansFromSupabase(): Promise<LoanRecord[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await selectLiveRows('loans');
    if (error) {
      if (isNetworkOrFetchError(error)) {
        console.warn('Supabase fetch [loans]: Cloud backend is currently offline. Using local data.');
      } else {
        console.warn('Supabase fetch issue [loans]:', error.message || error);
      }
      return null;
    }
    if (!data) return null;

    return data.map((row) => ({
      ...(row.details ?? {}),
      id: row.id,
      title: row.title,
      personOrBank: row.person_or_bank,
      type: row.type,
      totalAmount: Number(row.total_amount),
      remainingAmount: Number(row.remaining_amount),
      interestRate: Number(row.interest_rate || 0),
      dueDate: row.due_date,
      status: row.status,
      repayments: row.repayments || [],
      notes: row.notes,
    }));
  } catch (err) {
    if (isNetworkOrFetchError(err)) {
      console.warn('Supabase fetch [loans]: Network unreachable. Using local data.');
    } else {
      console.warn('Supabase fetch error [loans]:', err);
    }
    return null;
  }
}
