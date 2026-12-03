import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import type * as Auth from '../services/supabaseClient';

const bundle = buildSync({
  entryPoints: [fileURLToPath(new URL('../services/supabaseClient.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_SUPABASE_URL: 'https://test.supabase.co', VITE_SUPABASE_ANON_KEY: 'public-test-key', BASE_URL: '/' }) },
}).outputFiles[0].text;

function load(
  auth: Record<string, unknown>,
  rpc: (name: string, args?: Record<string, unknown>) => unknown = async () => ({ data: false, error: null }),
  registrationAuth = auth,
  native = false
) {
  const module = { exports: {} };
  const require = createRequire(import.meta.url);
  runInNewContext(bundle, {
    module, exports: module.exports,
    require: (name: string) => name === '@capacitor/core' ? {
      ...require(name), Capacitor: { isNativePlatform: () => native },
    } : name === '@supabase/supabase-js' ? {
      createClient: (_url: string, _key: string, options?: { auth: { persistSession: boolean; autoRefreshToken: boolean; detectSessionInUrl: boolean } }) => {
        if (options) {
          assert.equal(options.auth.persistSession, false);
          assert.equal(options.auth.autoRefreshToken, false);
          assert.equal(options.auth.detectSessionInUrl, false);
        }
        return { auth: options ? registrationAuth : auth, rpc };
      },
    } : require(name),
    window: { location: { origin: 'https://app.test' } }, console, URL, crypto: webcrypto, atob,
  });
  return module.exports as typeof Auth;
}

const user = { id: 'user', email: 'user@example.test', email_confirmed_at: '2026-11-02' };

test('password login rejects an unconfirmed session and clears it', async () => {
  let signedOut = false;
  const api = load({
    signInWithPassword: async () => ({ data: { session: {}, user: { ...user, email_confirmed_at: null } }, error: null }),
    signOut: async () => { signedOut = true; return { error: null }; },
  });
  await assert.rejects(api.signInUser(user.email, 'Strong-password1!', 'challenge'), /Verify your email/);
  assert.equal(signedOut, true);
});

test('signup verifies on an isolated client before password creation or main sign-in', async () => {
  const calls: string[] = [];
  const api = load({
    setSession: async (tokens: { access_token: string }) => {
      assert.equal(tokens.access_token, 'verified');
      calls.push('main-sign-in'); return { data: { user, session: {} }, error: null };
    },
  }, undefined, {
    signUp: async ({ options }: { options: { captchaToken: string } }) => {
      assert.equal(options.captchaToken, 'challenge'); calls.push('send'); return { error: null };
    },
    verifyOtp: async (request: { email: string; token: string; type: string }) => {
      assert.equal(request.type, 'signup');
      assert.equal(request.email, user.email);
      assert.equal(request.token, '123456');
      calls.push('verify');
      return { data: { session: {}, user }, error: null };
    },
    getUser: async () => ({ data: { user }, error: null }),
    getSession: async () => ({ data: { session: { user, access_token: 'verified', refresh_token: 'refresh' } } }),
    updateUser: async () => { calls.push('set-password'); return { error: null }; },
  });
  const registration = api.createEmailRegistration();
  await assert.rejects(registration.complete(user.email, 'Strong-password1!', 'User'), /Verify your email/);
  await registration.sendCode(user.email, 'challenge');
  await assert.rejects(registration.verifyCode(user.email, 'bad'), /numeric code/);
  assert.deepEqual(calls, ['send']);
  await registration.verifyCode(user.email, '123456');
  assert.deepEqual(calls, ['send', 'verify']);
  await assert.rejects(registration.complete('different@example.test', 'Strong-password1!', 'User'), /Verify your email/);
  await registration.complete(user.email, 'Strong-password1!', 'User');
  assert.deepEqual(calls, ['send', 'verify', 'set-password', 'main-sign-in']);
  await assert.rejects(registration.verifyCode(user.email, '123456'), /Request a code/);
  registration.reset();
  await assert.rejects(registration.complete(user.email, 'Strong-password1!', 'User'), /Verify your email/);
});

test('duplicate signup never queries account existence or reports an existing account', async () => {
  const credentials = new Set<string>();
  const api = load({
    signUp: async (params: { email: string; password: string }) => {
      assert.equal(params.email, user.email);
      credentials.add(params.password);
      return { error: { code: 'user_already_exists', message: 'do not disclose' } };
    },
  }, async () => assert.fail('Unexpected email lookup'));
  const registration = api.createEmailRegistration();
  await registration.sendCode(` ${user.email.toUpperCase()} `, 'first');
  await registration.sendCode(user.email, 'second');
  assert.equal(credentials.size, 2);
});

test('missing CAPTCHA blocks all three protected submissions before network calls', async () => {
  const api = load({});
  await assert.rejects(api.createEmailRegistration().sendCode(user.email, ''), /security check/);
  await assert.rejects(api.signInUser(user.email, 'password', ''), /security check/);
  await assert.rejects(api.sendPasswordResetEmail(user.email, ''), /security check/);
});

test('password login forwards proof and masks account-dependent provider errors', async () => {
  const api = load({ signInWithPassword: ({ options }: { options: { captchaToken: string } }) => {
    assert.equal(options.captchaToken, 'proof'); return { error: { message: 'Email not confirmed' } };
  } });
  await assert.rejects(api.signInUser(user.email, 'password', 'proof'), /Could not sign in/);
});

test('unexpected signup auto-confirmation never makes the transient session usable', async () => {
  const api = load({ signUp: () => ({ data: { session: { user } } }) });
  const registration = api.createEmailRegistration();
  await assert.rejects(registration.sendCode(user.email, 'proof'), /confirmation/);
  await assert.rejects(registration.verifyCode(user.email, '123456'), /Request a code/);
});

test('changing email during sending invalidates the OTP flow', async () => {
  let finish: (value: unknown) => void = () => {};
  const api = load({
    signUp: () => new Promise(resolve => { finish = resolve; }),
  });
  const registration = api.createEmailRegistration();
  const pending = registration.sendCode(user.email, 'proof');
  registration.reset();
  finish({ data: false, error: null });
  await assert.rejects(pending, /Email changed/);
  await assert.rejects(registration.verifyCode(user.email, '123456'), /Request a code/);
});

test('invalid email never queries the backend or sends a code', async () => {
  const api = load({
    signUp: async () => { assert.fail('Unexpected OTP'); },
  }, async () => { assert.fail('Unexpected lookup'); });
  const registration = api.createEmailRegistration();
  await assert.rejects(registration.sendCode('not an email', 'proof'), /valid email/);
  await assert.rejects(registration.sendCode(`${'x'.repeat(250)}@test.example`, 'proof'), /valid email/);
});

test('expired OTP and resend rate limits surface errors; no local bypass', async () => {
  const api = load({
    signUp: async () => ({ error: null }),
    verifyOtp: async () => ({ data: {}, error: new Error('Token expired') }),
  });
  const registration = api.createEmailRegistration();
  await registration.sendCode(user.email, 'proof');
  await assert.rejects(registration.verifyCode(user.email, '123456'), /Token expired/);
  const limited = load({ signUp: async () => ({ error: new Error('Rate limited') }) }).createEmailRegistration();
  await assert.rejects(limited.sendCode(user.email, 'proof'), /Email request unavailable/);
});

test('changing email while OTP verification is in flight invalidates the response', async () => {
  let finish: (value: unknown) => void = () => {};
  const api = load({
    signUp: async () => ({ error: null }),
    verifyOtp: () => new Promise(resolve => { finish = resolve; }),
  });
  const registration = api.createEmailRegistration();
  await registration.sendCode(user.email, 'proof');
  const pending = registration.verifyCode(user.email, '123456');
  registration.reset();
  finish({ data: { session: {}, user }, error: null });
  await assert.rejects(pending, /Email changed/);
  await assert.rejects(registration.complete(user.email, 'Strong-password1!', 'User'), /Verify your email/);
});

test('a session from OTP verification must belong to this confirmed mailbox before password setup', async () => {
  for (const result of [{ ...user, email: 'different@example.test' }, { ...user, email_confirmed_at: null }]) {
    const registration = load({ signUp: () => ({ error: null }),
      verifyOtp: () => ({ data: { session: {}, user: result }, error: null }) }).createEmailRegistration();
    await registration.sendCode(user.email, 'proof');
    await assert.rejects(registration.verifyCode(user.email, '123456'), /verified email session/);
    await assert.rejects(registration.complete(user.email, 'Strong-password1!', 'User'), /Verify your email/);
  }
});

test('cached unconfirmed users are never admitted', async () => {
  const api = load({ getSession: async () => ({ data: { session: { user: { ...user, email_confirmed_at: null } } } }) });
  assert.equal(await api.getCurrentUserSession(), null);
});

test('password reset validates strength and signs out after updating', async () => {
  const calls: string[] = [];
  const api = load({
    updateUser: async () => { calls.push('update'); return { error: null }; },
    signOut: async () => { calls.push('sign-out'); return { error: null }; },
  });

  await assert.rejects(api.updatePassword('weak'), /requirements/);
  assert.deepEqual(calls, []);
  await api.updatePassword('Strong-password1!');
  assert.deepEqual(calls, ['update', 'sign-out']);
});

test('native password recovery requests a code without a WebView-localhost redirect', async () => {
  let requestOptions: unknown = 'unset';
  const api = load({
    resetPasswordForEmail: async (_email: string, options: unknown) => { requestOptions = options; return { error: null }; },
    verifyOtp: async (request: { email: string; token: string; type: string }) => {
      assert.equal(request.email, user.email);
      assert.equal(request.type, 'recovery');
      assert.equal(request.token, '123456');
      return { data: { session: {}, user }, error: null };
    },
  }, undefined, undefined, true);
  await api.sendPasswordResetEmail(user.email, 'native-proof');
  assert.equal(JSON.stringify(requestOptions), '{"captchaToken":"native-proof"}');
  await assert.rejects(api.verifyPasswordRecoveryCode(user.email, 'invalid'), /numeric recovery code/);
  await api.verifyPasswordRecoveryCode(` ${user.email.toUpperCase()} `, '123456');
});

test('web recovery retains its whitelisted redirect and expired recovery codes surface failures', async () => {
  const api = load({
    resetPasswordForEmail: async (_email: string, options: { redirectTo: string; captchaToken: string }) => {
      assert.equal(options.redirectTo, 'https://app.test/');
      assert.equal(options.captchaToken, 'web-proof');
      return { error: null };
    },
    verifyOtp: async () => ({ data: {}, error: new Error('Recovery code expired') }),
  });
  await api.sendPasswordResetEmail(user.email, 'web-proof');
  await assert.rejects(api.verifyPasswordRecoveryCode(user.email, '123456'), /Recovery code expired/);
});

test('unconfirmed recovery sessions are rejected and cleared', async () => {
  let cleared = false;
  const api = load({
    verifyOtp: async () => ({ data: { session: {}, user: { ...user, email_confirmed_at: null } }, error: null }),
    signOut: async () => { cleared = true; return { error: null }; },
  });
  await assert.rejects(api.verifyPasswordRecoveryCode(user.email, '123456'), /verified session/);
  assert.equal(cleared, true);
});

test('account deletion calls only the self-service RPC and surfaces failures', async () => {
  let signedOut = false;
  const api = load({
    signOut: async () => { signedOut = true; return { error: null }; },
  }, async name => {
    assert.equal(name, 'delete_own_account');
    return { error: { message: 'Migration required' } };
  });
  await assert.rejects(api.deleteUserAccount(), /Migration required/);
  assert.equal(signedOut, false);
});

test('successful deletion clears the local auth session', async () => {
  let scope: string | undefined;
  const api = load({
    signOut: async (options: { scope: string }) => { scope = options.scope; return { error: null }; },
  }, async () => ({ error: null }));
  await api.deleteUserAccount();
  assert.equal(scope, 'local');
});

test('a local sign-out failure does not misreport a successful cloud account deletion', async () => {
  const api = load({
    signOut: async () => ({ error: { message: 'Local storage unavailable' } }),
  }, async () => ({ error: null }));
  const result = await api.deleteUserAccount();
  assert.match(result.warning!, /Account deleted, but local sign-out failed/);
});

const verifiedFactor = { id: 'factor', factor_type: 'totp', status: 'verified' };
const factors = (all: object[]) => async () => ({
  data: { all, totp: all.filter(factor => (factor as { status: string }).status === 'verified'), phone: [] }, error: null,
});

test('two-step setup removes an abandoned factor first and never enrolls a second active one', async () => {
  const calls: string[] = [];
  const api = load({ mfa: {
    listFactors: factors([{ id: 'stale', factor_type: 'totp', status: 'unverified' }]),
    unenroll: async ({ factorId }: { factorId: string }) => { calls.push(`unenroll:${factorId}`); return { data: {}, error: null }; },
    enroll: async ({ issuer }: { issuer: string }) => {
      calls.push(`enroll:${issuer}`);
      return { data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'SECRET', uri: 'otpauth://totp/x' } }, error: null };
    },
  } });
  assert.equal((await api.startTotpEnrollment()).factorId, 'new');
  assert.deepEqual(calls, ['unenroll:stale', 'enroll:MINARTH']);

  const active = load({ mfa: { listFactors: factors([verifiedFactor]), enroll: async () => assert.fail('must not enroll twice') } });
  await assert.rejects(active.startTotpEnrollment(), /already on/);
});

test('sign-in codes are checked locally, then against the verified factor only', async () => {
  const challenges: string[] = [];
  const api = load({ mfa: {
    listFactors: factors([{ id: 'pending', factor_type: 'totp', status: 'unverified' }, verifiedFactor]),
    challengeAndVerify: async (params: object) => { challenges.push(JSON.stringify(params)); return { data: { user }, error: null }; },
  } });
  await assert.rejects(api.verifyTwoStepCode('12345'), /6-digit/);
  assert.deepEqual(challenges, []);
  assert.equal((await api.verifyTwoStepCode('123 456')).id, user.id);
  assert.deepEqual(challenges, ['{"factorId":"factor","code":"123456"}']);
});

test('turning two-step off proves a current code before removing the factor', async () => {
  const calls: string[] = [];
  let accept = false;
  const api = load({ mfa: {
    listFactors: factors([verifiedFactor]),
    challengeAndVerify: async ({ code }: { code: string }) => {
      calls.push(`verify:${code}`);
      return accept ? { data: { user }, error: null } : { data: null, error: { code: 'mfa_verification_failed', status: 422 } };
    },
    unenroll: async ({ factorId }: { factorId: string }) => { calls.push(`unenroll:${factorId}`); return { data: {}, error: null }; },
  } });
  await assert.rejects(api.disableTwoStep('111111'), /incorrect or expired/);
  assert.deepEqual(calls, ['verify:111111']);
  accept = true;
  await api.disableTwoStep('222222');
  assert.deepEqual(calls, ['verify:111111', 'verify:222222', 'unenroll:factor']);
});

test('password change re-authenticates on a transient client, requires the authenticator code and signs out everywhere', async () => {
  const calls: string[] = [];
  const token = (aal: string) => `header.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.signature`;
  const transient = {
    signInWithPassword: async ({ options }: { options: { captchaToken: string } }) => {
      calls.push(`reauth:${options.captchaToken}`);
      return { data: { user, session: { access_token: token('aal1'), user: { ...user, factors: [verifiedFactor] } } }, error: null };
    },
    mfa: { challengeAndVerify: async ({ factorId, code }: { factorId: string; code: string }) => {
      calls.push(`verify:${factorId}:${code}`); return { data: {}, error: null };
    } },
    updateUser: async () => { calls.push('update'); return { error: null }; },
    signOut: async ({ scope }: { scope: string }) => { calls.push(`transient-sign-out:${scope}`); return { error: null }; },
  };
  const api = load({
    signInWithPassword: async () => assert.fail('the app session must not be replaced by an aal1 sign-in'),
    signOut: async (options?: { scope: string }) => { calls.push(`sign-out:${options?.scope ?? 'global'}`); return { error: null }; },
  }, undefined, transient);

  await assert.rejects(api.changeAccountPassword(user.email, 'Old-password1!', 'weak', 'proof'), /requirements/);
  assert.deepEqual(calls, []);
  await assert.rejects(api.changeAccountPassword(user.email, 'Old-password1!', 'Strong-password1!', 'proof'),
    (error: unknown) => error instanceof api.TwoStepCodeRequiredError);
  assert.deepEqual(calls, ['reauth:proof', 'transient-sign-out:local']);
  calls.length = 0;
  await api.changeAccountPassword(user.email, 'Old-password1!', 'Strong-password1!', 'proof', '123-456');
  assert.deepEqual(calls, ['reauth:proof', 'verify:factor:123456', 'update', 'sign-out:global']);
});
