import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import type { AuthModal as AuthComponent } from './AuthModal';
import type LandingPage from './LandingPage';
import type { ProfileSettings as ProfileComponent } from './settings/ProfileSettings';
import { SIDE_DEPTH_PX, sideFit } from './landing/landingMotion';

test('public entry opens the overview, ordinary auth forms or mandatory recovery without a guest workspace', () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL('./LandingPage.tsx', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  });
  const module: { exports: { default?: typeof LandingPage } } = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, require: createRequire(import.meta.url), console, Date,
  });
  const Entry = module.exports.default;
  assert.ok(Entry);
  const render = (mode: React.ComponentProps<typeof Entry>['mode']) =>
    renderToStaticMarkup(<Entry mode={mode} onModeChange={() => {}} onSuccess={() => {}} />);
  const overview = render(null);
  assert.match(overview, /<header[\s\S]+>Sign up /);
  assert.match(overview, /class="lp-root" data-auth="idle"/);
  assert.match(overview, /id="welcome-features"/);
  assert.match(overview, /id="welcome-more"/);
  assert.doesNotMatch(overview, /role="dialog"|<input|inert=""/);
  for (const [mode, title] of [['register', 'Create your account'], ['login', 'Welcome back']] as const) {
    const form = render(mode);
    assert.match(form, /class="lp-root" data-auth="open" data-layout="side"/);
    assert.match(form, /class="lp" inert=""/);
    assert.match(form, /data-state="open"/);
    assert.match(form, new RegExp(`id="auth-heading"[^>]*>${title}<`));
    assert.match(form, /aria-label="Close account form"/);
  }
  const recovery = render('set_new_password');
  assert.doesNotMatch(render('register'), /Continue with Google/); // rollout flag is unset
  assert.match(recovery, /Set New Password/);
  assert.match(recovery, /data-solo="true"/);
  assert.doesNotMatch(recovery, /id="welcome-features"|aria-label="Close account form"/);
});

test('side account form scales the swung-back page so it stays clear of the panel', () => {
  const rem = 16;
  for (const tilt of [10, 0]) {
    for (const width of [760, 800, 1024, 1440, 2560]) {
      const fit = sideFit(width, rem, tilt);
      const panel = Math.min(Math.max(22 * rem, .43 * width), 30 * rem);
      const angle = tilt * Math.PI / 180;
      const edge = width * fit;
      const projectedRight = rem + edge * Math.cos(angle) * SIDE_DEPTH_PX / (SIDE_DEPTH_PX + edge * Math.sin(angle));
      assert.ok(fit > .3 && fit <= 1, `${width}px fit ${fit}`);
      assert.ok(projectedRight <= width - panel - rem + .01, `${width}px page overlaps the form at ${tilt}deg`);
    }
  }
});

test('identity glass keeps all auth modes and required forms can be non-dismissible', () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL('./AuthModal.tsx', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    define: { 'import.meta.env': '{"VITE_GOOGLE_WEB_CLIENT_ID":"test.apps.googleusercontent.com"}' }, loader: { '.css': 'empty' },
  });
  const module: { exports: Partial<{ AuthModal: typeof AuthComponent }> } = { exports: {} };
  let native = false;
  const require = createRequire(import.meta.url);
  runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, require: (name: string) => name === '@capacitor/core' ? {
      ...require(name), Capacitor: { isNativePlatform: () => native },
    } : require(name), console, Date,
  });
  const { AuthModal } = module.exports;
  assert.ok(AuthModal);
  for (const initialMode of ['login', 'register', 'verify_email', 'forgot_password', 'set_new_password', 'mfa'] as const) {
    const markup = renderToStaticMarkup(
      <AuthModal initialMode={initialMode} canClose={false} onClose={() => {}} onSuccess={() => {}} />
    );
    assert.match(markup, /identity-glass identity-login/);
    assert.match(markup, /role="dialog" aria-modal="true" aria-labelledby="auth-heading"/);
    if (initialMode !== 'mfa') assert.match(markup, /type="submit"/);
    if (initialMode === 'login' || initialMode === 'register' || initialMode === 'verify_email') {
      assert.match(markup, /<button type="button" class="auth-google"[^>]*>[\s\S]*?Continue with Google<\/button>/);
    } else assert.doesNotMatch(markup, /Continue with Google/);
    assert.match(markup, /src="\.\/icons\/minarth.svg"/);
    assert.doesNotMatch(markup, /aria-label="Close account form"/);
    if (initialMode === 'login') {
      assert.match(markup, /Welcome back/);
      assert.match(markup, /Forgot Password\?/);
      assert.match(markup, /Register Now/);
      assert.match(markup, /type="email"/);
      assert.match(markup, /type="password"/);
    }
    if (initialMode === 'register' || initialMode === 'verify_email') {
      assert.match(markup, /<button[^>]*disabled=""[^>]*>Verify<\/button>/);
      assert.match(markup, /disabled=""[^>]*>Create account<\/button>/);
      assert.match(markup, /aria-label="Registration steps"/);
      assert.doesNotMatch(markup, /type="password"|autocomplete="new-password"|Show password|Confirm password|Password requirements/i);
    }
    if (initialMode === 'set_new_password') {
      assert.match(markup, /Confirm password/);
      assert.match(markup, /Password requirements/);
      assert.match(markup, /aria-label="Show new password"/);
      assert.doesNotMatch(markup, /value="[^"]+"/);
    }
  }
  assert.match(renderToStaticMarkup(<AuthModal onClose={() => {}} onSuccess={() => {}} />),
    /aria-label="Close account form"/);
  native = true;
  const recovery = renderToStaticMarkup(<AuthModal initialMode="forgot_password" onClose={() => {}} onSuccess={() => {}} />);
  assert.match(recovery, /Send recovery code/);
  assert.doesNotMatch(recovery, /Send reset link/);
});

test('profile settings expose personal details and sign out without a modal', () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL('./settings/ProfileSettings.tsx', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    define: { 'import.meta.env': '{}' },
  });
  const module: { exports: Partial<{ ProfileSettings: typeof ProfileComponent }> } = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, require: createRequire(import.meta.url), console,
  });
  const { ProfileSettings } = module.exports;
  assert.ok(ProfileSettings);
  const markup = renderToStaticMarkup(
    <ProfileSettings
      settings={{
        userName: 'Test', userEmail: 'test@example.com', currencySymbol: '$', currencyCode: 'USD',
        passcodeEnabled: false, locationTracking: false, autoExtractSms: false,
        notificationsEnabled: false,
      }}
      authUserEmail="account@example.com"
      onUpdateSettings={() => {}} onSignOut={() => {}}
    />
  );
  assert.match(markup, /id="settings-profile"/);
  assert.match(markup, /Profile settings/);
  assert.match(markup, /<button type="submit" disabled=""[^>]*>[\s\S]*?Save Changes<\/button>/);
  assert.match(markup, /for="profile-display-name"/);
  assert.match(markup, /for="profile-contact-email"/);
  assert.match(markup, /This email identifies your account and cannot be edited/);
  assert.match(markup, /<input id="profile-contact-email"[^>]*readOnly=""[^>]*value="account@example.com"/i);
  assert.doesNotMatch(markup, /value="test@example.com"/);
  assert.doesNotMatch(markup.match(/<input id="profile-display-name"[^>]*>/)?.[0] || '', /readonly|disabled/i);
  assert.doesNotMatch(markup, /role="dialog"|aria-modal|Export Backup|Profile sections/);
  for (const action of ['Upload Photo', 'Save Changes', 'Sign out']) {
    assert.match(markup, new RegExp(action));
  }
});
