import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import type { AdminView } from './AdminView';
import type { AdminUserRow, AdminUsageSummary } from '../services/adminService';

const user: AdminUserRow = {
  userId: 'synthetic-user', email: 'test@example.com', displayName: 'Test User',
  createdAt: '2026-01-01T12:00:00Z', lastSignInAt: '2026-11-01T12:00:00Z',
  emailConfirmed: true, banned: false, isAdmin: false, plan: 'premium',
  subscriptionActive: true, subscriptionExpiresAt: '2027-01-01T12:00:00Z',
  lastSeenAt: new Date().toISOString(), sessionCount: 12, platform: 'android',
  appVersion: 'test', transactionCount: 31, accountCount: 2, investmentCount: 4, loanCount: 1,
};
const summary: AdminUsageSummary = {
  totalUsers: 2, verifiedUsers: 1, newUsers7d: 1, activeUsers24h: 1,
  activeUsers7d: 1, activeUsers30d: 1, premiumUsers: 1, freeUsers: 1,
  suspendedUsers: 0, totalTransactions: 31, totalAccounts: 2,
  totalInvestments: 4, totalLoans: 1, totalSessions: 12,
};

function renderLoaded(options: { users?: AdminUserRow[]; query?: string; filter?: string; sort?: string; busyId?: string; currentUserId?: string; error?: string; grantFor?: AdminUserRow } = {}) {
  const source = readFileSync(new URL('./AdminView.tsx', import.meta.url), 'utf8');
  const code = transformSync(source, { loader: 'tsx', format: 'cjs' }).code;
  const module = { exports: {} as { AdminView?: typeof AdminView } };
  const require = createRequire(import.meta.url);
  let stateIndex = 0;
  const states: Record<number, unknown> = {
    0: options.users ?? [user], 1: summary, 2: false, 3: options.error ?? null,
    5: options.query ?? '', 6: options.filter ?? 'all', 7: options.grantFor ?? null, 9: options.busyId ?? null,
    11: options.sort ?? 'newest',
  };
  runInNewContext(code, {
    module, exports: module.exports,
    require: (name: string) => name === 'react' ? {
      ...React,
      useState: (initial: unknown) => {
        const index = stateIndex++;
        return React.useState(index in states ? states[index] : initial);
      },
    } : name === '../services/adminService' ? {} : require(name),
  });
  assert.ok(module.exports.AdminView);
  return renderToStaticMarkup(<module.exports.AdminView currentUserId={options.currentUserId} />);
}

test('KPIs start collapsed with useful summaries and user details include existing auth and usage data', () => {
  const html = renderLoaded();
  assert.match(html, /aria-label="Key performance indicators"/);
  assert.match(html, /2 users · 1 active in 7d · 1 subscribed/);
  assert.match(html, /12 sessions · 31 transactions/);
  assert.equal((html.match(/<details/g) ?? []).length, 4);
  assert.doesNotMatch(html, /<details[^>]*\sopen[=>]/);
  for (const label of ['Verified emails', 'Active 30d', 'Email verified', 'User ID', 'Last sign-in', 'Cloud records', 'Transactions', 'Accounts', 'Investments', 'Loans']) {
    assert.ok(html.includes(label), label);
  }
  assert.ok(html.includes(new Date(user.lastSignInAt!).toLocaleString()));
  assert.match(html, /User details[\s\S]*synthetic-user/);
  assert.match(html, /Manage user[\s\S]*Delete data[\s\S]*Delete user/);
});

test('search includes IDs, filters compose with search and sorting does not mutate users', () => {
  const other = { ...user, userId: 'other', displayName: 'Alpha', email: 'alpha@example.com',
    createdAt: '2026-10-01T12:00:00Z', lastSeenAt: null, sessionCount: 0,
    emailConfirmed: false, subscriptionActive: false };
  const users = [user, other];
  const search = renderLoaded({ users, query: 'SYNTHETIC-USER' });
  assert.match(search, /1 of 2 users/);
  assert.doesNotMatch(search, /<article aria-label="Alpha"/);
  const none = renderLoaded({ users, query: 'synthetic-user', filter: 'free' });
  assert.match(none, /No users match/);
  for (const [sort, first] of [['newest', 'Alpha'], ['activity', 'Test User'], ['sessions', 'Test User'], ['name', 'Alpha']]) {
    const html = renderLoaded({ users, sort });
    assert.equal(html.match(/<article aria-label="([^"]+)"/)?.[1], first);
  }
  assert.equal(users[0], user);
});

test('missing activity stays explicit and self/admin destructive safeguards remain intact', () => {
  const html = renderLoaded({ users: [{ ...user, isAdmin: true, emailConfirmed: false,
    subscriptionActive: false, lastSignInAt: null, lastSeenAt: null, platform: null, appVersion: null }],
    currentUserId: user.userId });
  assert.match(html, /Email unverified/);
  assert.match(html, /Not recorded/);
  assert.match(html, /No active subscription/);
  assert.match(html, />You<\/span>/);
  assert.doesNotMatch(html, />Suspend<\/button>|>Delete data<\/button>|>Delete user<\/button>/);
  const busy = renderLoaded({ busyId: user.userId });
  assert.match(busy, /Applying changes/);
  assert.doesNotMatch(busy, /<button type="button"(?![^>]*disabled="")[^>]*>[\s\S]*?Grant<\/button>/);
  assert.doesNotMatch(renderLoaded({ users: [], error: 'Access denied' }), /No users yet/);
});

test('grant validation feedback is inside the active dialog, not behind its overlay', () => {
  const html = renderLoaded({ grantFor: user, error: 'Enter a whole number of days between 1 and 3650.' });
  assert.equal((html.match(/role="alert"/g) ?? []).length, 1);
  assert.match(html, /role="dialog" aria-modal="true" aria-label="Grant subscription"[\s\S]*role="alert"[\s\S]*Enter a whole number/);
});
