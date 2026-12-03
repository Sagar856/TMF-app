/** Pure helpers for opt-in authenticator-app (TOTP) two-step verification. */

export const TOTP_DIGITS = 6;

/** Removes the spaces and dashes authenticator apps and password managers insert. */
export function normalizeTotpCode(value: string): string {
  return value.replace(/[\s-]/g, '');
}

/** Keeps only the code digits a user typed or pasted into a code field. */
export function sanitizeTotpInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, TOTP_DIGITS);
}

export function isTotpCode(value: string): boolean {
  return /^\d{6}$/.test(value);
}

/** Groups a base32 setup key for manual entry, e.g. "JBSW Y3DP EHPK 3PXP". */
export function formatTotpSecret(secret: string): string {
  return secret.replace(/\s+/g, '').match(/.{1,4}/g)?.join(' ') ?? '';
}

interface FactorLike { status?: string }
interface SessionLike { access_token?: string; user?: { factors?: FactorLike[] | null } | null }

function tokenAssuranceLevel(token: string | undefined): string | null {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as { aal?: unknown };
    return typeof claims.aal === 'string' ? claims.aal : null;
  } catch {
    return null;
  }
}

/**
 * Whether a signed-in session must still complete the authenticator-code step.
 * Mirrors supabase-js getAuthenticatorAssuranceLevel() without taking the auth
 * lock, so onAuthStateChange callbacks can use it without deadlocking.
 */
export function sessionNeedsTwoStep(session: SessionLike | null | undefined): boolean {
  if (!session?.user?.factors?.some(factor => factor.status === 'verified')) return false;
  return tokenAssuranceLevel(session.access_token) !== 'aal2';
}

export function twoStepErrorMessage(error: { code?: string; status?: number } | null | undefined): string {
  const code = error?.code ?? '';
  if (['mfa_verification_failed', 'mfa_challenge_expired', 'mfa_verification_rejected'].includes(code)) {
    return 'That code is incorrect or expired. Enter the newest code from your authenticator app.';
  }
  if (error?.status === 429 || code === 'over_request_rate_limit') return 'Too many attempts. Wait a minute, then try again.';
  if (code === 'insufficient_aal') return 'Enter your authenticator code first.';
  if (code === 'mfa_totp_enroll_not_enabled' || code === 'mfa_totp_verify_not_enabled') {
    return 'Authenticator apps are not enabled for this app yet.';
  }
  if (code === 'mfa_verified_factor_exists') return 'Two-step verification is already on.';
  return 'Two-step verification is unavailable right now. Check your connection and try again.';
}
