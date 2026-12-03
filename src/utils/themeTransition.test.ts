import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markThemeOrigin, themeRevealRadius, transitionTheme } from './themeTransition';

function harness(withTransitions: boolean) {
  const classes = new Set<string>(['dark']);
  const vars = new Map<string, string>();
  const root = {
    classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); return on; } },
    style: { setProperty: (name: string, value: string) => { vars.set(name, value); } },
    dataset: {} as Record<string, string>,
  };
  const body = {};
  const finishes: Array<() => void> = [];
  const calls: string[] = [];
  const doc = {
    documentElement: root as unknown as HTMLElement,
    body: body as HTMLElement,
    activeElement: body as Element,
    visibilityState: 'visible' as DocumentVisibilityState,
    defaultView: { innerWidth: 400, innerHeight: 800 },
    startViewTransition: withTransitions ? (update: () => void) => {
      calls.push(`snapshot:${[...classes].join()}`);
      update();
      calls.push(`updated:${[...classes].join()}`);
      return { finished: new Promise<void>(resolve => finishes.push(resolve)) };
    } : undefined,
  };
  return { doc, root, classes, vars, calls, finishes };
}

const element = (x: number, y: number) => ({ getBoundingClientRect: () => ({ left: x - 20, top: y - 20, width: 40, height: 40 }) }) as unknown as Element;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('theme switches apply immediately without View Transitions or with reduced motion', () => {
  for (const [api, reduced] of [[false, false], [true, true]] as const) {
    const h = harness(api);
    markThemeOrigin(element(100, 50));
    transitionTheme(h.doc, 'light', reduced);
    assert.deepEqual([...h.classes], ['light']);
    assert.deepEqual(h.calls, []);
    assert.equal(h.root.dataset.themeShift, undefined);
  }
});

test('theme spreads from the pressed control and only the latest switch clears the effect', async () => {
  const h = harness(true);
  markThemeOrigin(element(360, 30));
  transitionTheme(h.doc, 'light', false);
  assert.deepEqual(h.calls, ['snapshot:dark', 'updated:light']);
  assert.equal(h.root.dataset.themeShift, 'light');
  assert.equal(h.vars.get('--theme-x'), '360px');
  assert.equal(h.vars.get('--theme-y'), '30px');
  assert.equal(h.vars.get('--theme-max'), `${themeRevealRadius({ x: 360, y: 30 }, 400, 800)}px`);

  h.doc.activeElement = element(200, 700);
  transitionTheme(h.doc, 'dark', false);
  assert.equal(h.vars.get('--theme-x'), '200px');
  assert.equal(h.vars.get('--theme-y'), '700px');
  h.finishes[0]();
  await tick();
  assert.equal(h.root.dataset.themeShift, 'dark');
  h.finishes[1]();
  await tick();
  assert.equal(h.root.dataset.themeShift, undefined);
  assert.deepEqual([...h.classes], ['dark']);
});
