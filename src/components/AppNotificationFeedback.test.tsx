import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { notificationCategoryConfirmation } from '../utils/notificationCategoryFeedback';
import { prepareNotificationAdd } from '../services/notificationCategorization';
import { INITIAL_CATEGORIES } from '../data/initialData';
import type { FinancialAccount, ParsedNotification, Transaction } from '../types/finance';

const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  const persistPaymentTransaction =');
const end = source.indexOf('\n  const historyTransaction =', start);
assert.ok(start >= 0 && end > start);
const handlers = transformSync(`${source.slice(start, end)}\n({ handleConfirmAddNotification, handleIgnoreNotification });`, { loader: 'tsx' }).code;

function effect(marker: string, endMarker: string) {
  const at = source.indexOf(marker);
  const begin = source.lastIndexOf('  useEffect(() => {', at);
  const finish = source.indexOf(endMarker, at);
  assert.ok(at >= 0 && begin >= 0 && finish > at);
  return transformSync(`${source.slice(begin, finish)}\n  }, []);`, { loader: 'tsx' }).code;
}

function harness(failingKey?: string, reply: Partial<ParsedNotification> = {}) {
  const notification: ParsedNotification = {
    id: 'native_payment', type: 'debit', payeeOrPayer: 'Synthetic merchant', category: 'Food & Dining', subcategory: 'Restaurants',
    amount: 125, date: '2026-11-27', time: '12:00', rawText: 'Rs 125 debited from a/c XX4411 to Synthetic merchant',
    accountLast4: '4411', status: 'pending', appSource: 'Bank', confidenceScore: 1, requiresManualVerification: false, ...reply,
  };
  const bank: FinancialAccount = { id: 'bank', type: 'Bank', name: 'Bank', bankName: 'Bank', accountNumberLast4: '4411', balance: 500, isDefault: true };
  const messages: { message: string; type: string }[] = [];
  const refs: { current: unknown }[] = [];
  let writes = 0;
  const state = {
    transactions: [], accounts: [bank], categories: INITIAL_CATEGORIES, pendingNotifications: [notification],
    authUser: { id: 'owner' }, financialEpoch: 1,
    safeSetItem: (key: string) => key !== failingKey,
    safeGetItem: () => 'owner',
    readFinancialEpoch: () => 1,
    persistFinancialState: () => { writes++; return failingKey !== 'tmf_financial_state'; },
    showToast: (message: string, type: string) => messages.push({ message, type }),
    hasUnmatchedPaymentAccount: () => false,
    applyNotificationCategoryOverride: (value: typeof notification) => value,
    prepareNotificationAdd: async (...args: Parameters<typeof prepareNotificationAdd>) => prepareNotificationAdd(...args),
    enqueueCategoryJob: () => {},
    notificationCategoryConfirmation, settings: { currencySymbol: 'INR ' },
    cloudGenerationRef: { current: 1 }, isUnlocked: true,
    useRef: (current: unknown) => { const ref = { current }; refs.push(ref); return ref; },
    recordExtractedHistory: () => {}, queueNotificationResolution: () => {},
    resolveInterceptedPayment: async () => {}, setCategories: () => {}, setAccounts: () => {},
    setTransactions: () => {}, setPendingNotifications: () => {}, setIsNotificationModalOpen: () => {},
  };
  const actions = runInNewContext(handlers, state) as {
    handleConfirmAddNotification: (value: typeof notification) => Promise<void>;
    handleIgnoreNotification: (id: string) => void;
  };
  return { actions, messages, notification, state, refs, writes: () => writes };
}

test('notification add confirms local persistence and the amount/category, and reports write failures', async () => {
  const success = harness();
  await success.actions.handleConfirmAddNotification(success.notification);
  assert.match(success.messages[0].message, /added on this device.*Cloud sync is separate/i);
  assert.match(success.messages[0].message, /INR 125.00 transaction moved under Food/);
  for (const key of ['tmf_financial_state']) {
    const failure = harness(key);
    await failure.actions.handleConfirmAddNotification(failure.notification);
    assert.equal(failure.messages[0].type, 'error');
    assert.doesNotMatch(failure.messages[0].message, /added/i);
  }
});

test('notification categorisation suppresses duplicate Add and discards results after an edit or account change', async () => {
  for (const change of ['none', 'edit', 'account']) {
    const h = harness();
    let finish!: () => void;
    let calls = 0;
    h.state.prepareNotificationAdd = (...args) => {
      calls++;
      return new Promise(resolve => { finish = () => resolve(prepareNotificationAdd(...args)); });
    };
    const saving = h.actions.handleConfirmAddNotification(h.notification);
    await h.actions.handleConfirmAddNotification(h.notification);
    assert.equal(calls, 1);
    assert.equal(h.writes(), 0);
    if (change === 'edit') {
      const current = h.refs[0].current as { transactions: unknown[] };
      h.refs[0].current = { ...current, transactions: [{ id: 'new-edit' }] };
    }
    if (change === 'account') h.state.cloudGenerationRef.current++;
    finish();
    await saving;
    assert.equal(h.writes(), change === 'none' ? 1 : 0);
    if (change === 'edit') assert.match(h.messages[0].message, /changed during categorisation/);
    if (change === 'account') assert.equal(h.messages.length, 0);
  }
});

test('notification ignore confirms only after local queue persistence', () => {
  const success = harness();
  success.actions.handleIgnoreNotification(success.notification.id);
  assert.match(success.messages[0].message, /ignored on this device/i);
  const failure = harness('tmf_pending_notifications');
  failure.actions.handleIgnoreNotification(failure.notification.id);
  assert.equal(failure.messages[0].type, 'error');
  assert.doesNotMatch(failure.messages[0].message, /ignored on this device/i);
});

test('budget alerts and native payment prompts wait until onboarding, unlock and hydration finish', () => {
  const budget = effect('checkBudgetThresholds(transactions', '\n  }, [promptsReady, transactions');
  const actions = effect('paymentActions.length === 0) return;', '\n  }, [paymentActions, pendingNotifications, promptsReady');
  for (const promptsReady of [false, true]) {
    const calls: string[] = [];
    const context = {
      promptsReady, console, useEffect: (run: () => void) => run(),
      settings: { notificationsEnabled: true, budgetAlertsEnabled: true, currencySymbol: 'INR', locale: 'en-IN' },
      transactions: [], categories: [], editingTransaction: null,
      checkBudgetThresholds: () => {
        calls.push('budget-check');
        return [{ id: 'alert', categoryName: 'Food', percent: 90, monthLabel: 'Nov', timestamp: 1 }];
      },
      recordNotificationHistory: () => {}, setActiveBudgetPushAlert: () => calls.push('budget-banner'),
      paymentActions: [{ id: 'payment', action: 'open' }], pendingNotifications: [{ id: 'native_payment' }],
      setPaymentActions: () => {}, handleConfirmEditNotification: () => {}, handleConfirmAddNotification: () => {},
      setIsNotificationModalOpen: () => calls.push('payment-modal'), acknowledgePaymentAction: async () => {},
    };
    runInNewContext(budget, context);
    runInNewContext(actions, context);
    assert.deepEqual(calls, promptsReady ? ['budget-check', 'budget-banner', 'payment-modal'] : []);
  }
});

test('fresh Android startup does not enable native capture, reminders or UI prompts before the walkthrough finishes', () => {
  const onboarding = source.slice(source.indexOf('  const onboardingComplete ='), source.indexOf('  // Admin UI visibility'));
  const readiness = source.slice(source.indexOf('  const cloudReady ='), source.indexOf('  const assistantCategorization ='));
  const native = effect('void configureNotificationInterceptor(settings.autoExtractSms', '\n  }, [settings.autoExtractSms');
  const reminder = effect('return configureDailyReviewReminder(authUserId', '\n  }, [authLoading, authUserId');
  const storage = new Map<string, string>();
  const run = (signedIn: boolean, loading = false, unlocked = true, hydrated = true) => {
    const calls: string[] = [];
    const context = {
      authUserId: signedIn ? 'synthetic-owner' : null,
      authUser: signedIn ? { id: 'synthetic-owner' } : null,
      isAuthenticated: signedIn, onboardedOwner: null,
      isOnboardingComplete: (id: string) => storage.get(`tmf_walkthrough_v1_${id}`) === 'complete',
      isCloudBackendConfigured: () => true, authLoading: loading, isAppLoading: false, isUnlocked: unlocked, cloudHydrated: hydrated,
      settings: { autoExtractSms: true, notificationsEnabled: true, locationTracking: false },
      accounts: [], ignoredAccountSuggestions: [], console,
      useEffect: (run: () => void) => run(),
      configureNotificationInterceptor: async (enabled: boolean) => { if (enabled) calls.push('capture'); },
      configureDailyReviewReminder: (_owner: string | null, enabled: boolean) => { if (enabled) calls.push('reminder'); },
    };
    const ready = runInNewContext(transformSync(`${onboarding}\n${readiness}\n${native}\n${reminder}\npromptsReady;`,
      { loader: 'tsx' }).code, context);
    return { calls, ready };
  };
  for (const phase of ['signed-out', 'mfa-pending', 'permissions', 'theme', 'walkthrough']) {
    if (phase === 'walkthrough') storage.set('tmf_first_login_setup_v1_synthetic-owner', 'complete');
    const result = run(!['signed-out', 'mfa-pending'].includes(phase));
    assert.deepEqual(result.calls, [], `${phase} must not start native notifications`);
    assert.equal(result.ready, false, `${phase} must not open in-app prompts`);
  }
  storage.set('tmf_walkthrough_v1_synthetic-owner', 'complete');
  assert.deepEqual(run(true), { calls: ['capture', 'reminder'], ready: true });
  assert.equal(run(true, true).ready, false);
  assert.equal(run(true, false, false).ready, false);
  assert.equal(run(true, false, true, false).ready, false);
  assert.deepEqual(run(false), { calls: [], ready: false }, 'completion for a previous owner cannot admit a signed-out session');
});

test('notification Adds before a rerender preserve prior saves and recognise already-saved payments', async () => {
  const h = harness();
  await h.actions.handleConfirmAddNotification(h.notification);
  await h.actions.handleConfirmAddNotification({ ...h.notification, id: 'native_second' });
  const current = h.refs[0].current as { transactions: { id: string }[] };
  assert.deepEqual(Array.from(current.transactions, transaction => transaction.id), ['tx_native_second', 'tx_native_payment']);
  assert.equal(h.writes(), 2);
  await h.actions.handleConfirmAddNotification(h.notification);
  assert.equal(h.writes(), 2);
  assert.match(h.messages.at(-1)?.message || '', /already added/);
});

test('unmatched input is handed off durably before payment persistence and does not block a successful Add', async () => {
  const h = harness(undefined, { categoryOverride: 'commuting costs', description: 'dinner' });
  const order: string[] = [];
  h.state.enqueueCategoryJob = () => { order.push('queue'); };
  h.state.persistFinancialState = () => { order.push('save'); return true; };
  await h.actions.handleConfirmAddNotification(h.notification);
  assert.deepEqual(order, ['queue', 'save']);
  assert.match(h.messages[0].message, /Category review queued/);
  const failure = harness(undefined, { categoryOverride: 'unmatched input' });
  failure.state.enqueueCategoryJob = () => { throw new Error('Could not retain category review'); };
  await failure.actions.handleConfirmAddNotification(failure.notification);
  assert.equal(failure.writes(), 0);
  assert.equal(failure.messages[0].type, 'error');
});

test('foreground Add accepts the suggestion or a clear inline reply without queuing a second decision', async () => {
  for (const [reply, expectedCategory, expectedSubcategory] of [
    [{}, 'Transport & Fuel', 'Cab Services'],
    [{ categoryOverride: 'dinner', description: 'Cab ride' }, 'Food & Dining', 'Restaurants'],
    [{ description: 'Weekly grocery run' }, 'Food & Dining', 'Groceries'],
    [{ description: 'Paid for WiFi' }, 'Bills & Utilities', 'Internet'],
  ] as const) {
    const h = harness(undefined, { category: 'Transport & Fuel', subcategory: 'Cab Services', ...reply });
    h.state.enqueueCategoryJob = () => assert.fail('Clear inputs must not enqueue a job');
    await h.actions.handleConfirmAddNotification(h.notification);
    const { transactions: [tx], accounts } = h.refs[0].current as { transactions: Transaction[]; accounts: FinancialAccount[] };
    assert.equal(tx.category, expectedCategory);
    assert.equal(tx.subcategory, expectedSubcategory);
    assert.equal(tx.categoryOrigin, 'user-edited');
    assert.equal(tx.title, h.notification.description || h.notification.payeeOrPayer);
    assert.equal(accounts[0].balance, 375);
  }
});
