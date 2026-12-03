import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import type { AppUpdatePrompt } from './AppUpdatePrompt';

async function harness() {
  let index = 0;
  const slots: unknown[] = [];
  const effects = new Map<number, { deps: unknown[]; cleanup?: () => void }>();
  const pending: (() => void)[] = [];
  const timers = new Set<() => void>();
  const background: boolean[] = [];
  let checks = 0;
  let finish: (() => void) | undefined;
  const result = { installed: { supported: true }, update: { versionName: '1.0.8', versionCode: 42, size: 1024 } };
  const mock = {
    canCheckApkUpdates: () => true,
    configureAutomaticUpdateChecks: async (enabled: boolean) => { background.push(enabled); },
    checkForApkUpdate: () => { checks++; return new Promise(resolve => { finish = () => resolve(result); }); },
    CHECK_APP_UPDATE_EVENT: 'check-update',
  };
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./AppUpdatePrompt.tsx', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{
      name: 'update-mocks',
      setup(build) {
        build.onLoad({ filter: /[\\/]hooks[\\/]useDialog\.ts$/ }, () => ({ contents: 'export const useDialog = () => ({ current: null });' }));
        build.onLoad({ filter: /[\\/]services[\\/]appUpdates\.ts$/ }, () => ({
          contents: 'export const { canCheckApkUpdates, configureAutomaticUpdateChecks, checkForApkUpdate, CHECK_APP_UPDATE_EVENT, downloadAndInstallApk } = globalThis.mock;',
        }));
      },
    }],
  });
  const require = createRequire(import.meta.url);
  const module: { exports: { AppUpdatePrompt?: typeof AppUpdatePrompt } } = { exports: {} };
  const state = (initial: unknown) => {
    const slot = index++;
    if (!(slot in slots)) slots[slot] = initial;
    return [slots[slot], (value: unknown) => { slots[slot] = value; }];
  };
  runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, mock, console,
    window: { addEventListener() {}, removeEventListener() {} },
    setTimeout: (callback: () => void) => { timers.add(callback); return callback; },
    clearTimeout: (callback: () => void) => timers.delete(callback),
    require: (name: string) => name === '@capacitor/app'
      ? { App: { addListener: async () => ({ remove() {} }) } }
      : name === 'react' ? {
        ...React, useState: state,
        useRef: (initial: unknown) => state({ current: initial })[0],
        useEffect: (run: () => (() => void) | void, deps: unknown[]) => {
          const slot = index++;
          const previous = effects.get(slot);
          if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
          pending.push(() => {
            previous?.cleanup?.();
            effects.set(slot, { deps, cleanup: run() || undefined });
          });
        },
      } : require(name),
  });
  return {
    background,
    checks: () => checks,
    render(props: React.ComponentProps<typeof AppUpdatePrompt> = {}) {
      index = 0;
      const element = module.exports.AppUpdatePrompt!(props);
      pending.splice(0).forEach(effect => effect());
      return element;
    },
    tick() { const queued = [...timers]; timers.clear(); queued.forEach(run => run()); },
    async resolve() { finish?.(); await new Promise(resolve => setImmediate(resolve)); },
  };
}

test('landing updates remain available without enabling native background notifications', async () => {
  const h = await harness();
  assert.equal(h.render(), null);
  h.tick();
  await h.resolve();
  assert.equal(h.checks(), 1);
  assert.deepEqual(h.background, [false]);
  assert.notEqual(h.render(), null);
});

test('onboarding suppresses update checks and completed setup enables them', async () => {
  const h = await harness();
  assert.equal(h.render({ enabled: false }), null);
  h.tick();
  assert.equal(h.checks(), 0);
  h.render({ enabled: true, backgroundEnabled: true });
  h.tick();
  await h.resolve();
  assert.deepEqual(h.background, [false, true]);
  assert.notEqual(h.render({ enabled: true, backgroundEnabled: true }), null);
  assert.equal(h.render({ enabled: false, backgroundEnabled: false }), null, 'an open prompt is hidden when the gate closes');
});

test('an update result arriving during onboarding cannot reopen a prompt', async () => {
  const h = await harness();
  h.render();
  h.tick();
  h.render({ enabled: false });
  await h.resolve();
  assert.equal(h.render({ enabled: false }), null);
  assert.equal(h.render({ enabled: true }), null, 'cancelled check must not retain an open prompt');
});
