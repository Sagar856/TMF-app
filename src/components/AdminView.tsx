import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, ShieldCheck, Ban, CheckCircle2, Gift, XCircle, Trash2, Eraser, ChevronDown, Users, Activity } from 'lucide-react';
import {
  AdminUserRow,
  AdminUsageSummary,
  deleteUser,
  deleteUserData,
  fetchAdminUsageSummary,
  fetchAdminUsers,
  grantSubscription,
  revokeSubscription,
  setUserSuspended,
} from '../services/adminService';

type Filter = 'all' | 'active' | 'premium' | 'free' | 'suspended';
type Grant = { plan: 'premium' | 'lifetime'; days: string; note: string };
type Sort = 'newest' | 'activity' | 'sessions' | 'name';

const ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtAgo = (iso: string | null) => {
  if (!iso) return 'Never';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
};

const Stat: React.FC<{ label: string; value: number | string; hint?: string }> = ({ label, value, hint }) => (
  <div className="border border-line rounded-xl p-4 bg-surface-2">
    <div className="text-xs text-content-3">{label}</div>
    <div className="text-2xl font-bold tabular-nums text-content-1 mt-1">{typeof value === 'number' ? value.toLocaleString() : value}</div>
    {hint && <div className="text-xs text-content-3 mt-1">{hint}</div>}
  </div>
);

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-xs text-content-3">{label}</dt>
    <dd className="mt-1 text-sm text-content-1 break-words">{children}</dd>
  </div>
);

export const AdminView: React.FC<{ currentUserId?: string }> = ({ currentUserId }) => {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [summary, setSummary] = useState<AdminUsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [grantFor, setGrantFor] = useState<AdminUserRow | null>(null);
  const [grant, setGrant] = useState<Grant>({ plan: 'premium', days: '30', note: '' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ user: AdminUserRow; mode: 'data' | 'account'; typed: string } | null>(null);
  const [sort, setSort] = useState<Sort>('newest');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, stats] = await Promise.all([fetchAdminUsers(), fetchAdminUsageSummary()]);
      setUsers(list);
      setSummary(stats);
      setUpdatedAt(new Date());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load admin data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const now = Date.now();
    return users.filter((u) => {
      if (q && !`${u.email} ${u.displayName ?? ''} ${u.userId}`.toLowerCase().includes(q)) return false;
      switch (filter) {
        case 'active': return Boolean(u.lastSeenAt) && now - new Date(u.lastSeenAt!).getTime() < ACTIVE_WINDOW_MS;
        case 'premium': return u.subscriptionActive;
        case 'free': return !u.subscriptionActive;
        case 'suspended': return u.banned;
        default: return true;
      }
    }).sort((a, b) => {
      switch (sort) {
        case 'activity': return (b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0) - (a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0);
        case 'sessions': return b.sessionCount - a.sessionCount;
        case 'name': return (a.displayName || a.email).localeCompare(b.displayName || b.email);
        default: return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });
  }, [users, query, filter, sort]);

  const run = async (user: AdminUserRow, action: () => Promise<void>, success: string) => {
    setBusyId(user.userId);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(success);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const submitGrant = async () => {
    if (!grantFor) return;
    const days = Number(grant.days);
    if (grant.plan === 'premium' && (!Number.isInteger(days) || days < 1 || days > 3650)) {
      setError('Enter a whole number of days between 1 and 3650.');
      return;
    }
    const target = grantFor;
    setGrantFor(null);
    await run(target, () => grantSubscription(target.userId, grant.plan, grant.plan === 'premium' ? days : null, grant.note),
      `Granted ${grant.plan} to ${target.email}`);
    setGrant({ plan: 'premium', days: '30', note: '' });
  };

  const submitDelete = async () => {
    if (!confirmDelete || confirmDelete.typed.trim().toLowerCase() !== confirmDelete.user.email.toLowerCase()) return;
    const { user, mode } = confirmDelete;
    setConfirmDelete(null);
    await run(
      user,
      () => (mode === 'data' ? deleteUserData(user.userId) : deleteUser(user.userId)),
      mode === 'data' ? `Deleted all data for ${user.email}` : `Deleted user ${user.email}`,
    );
  };

  const btn = 'inline-flex min-h-11 items-center justify-center gap-2 px-3 py-2 rounded-lg border border-line text-xs font-medium hover:bg-surface-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-content-1 text-xl sm:text-2xl font-bold">
            <ShieldCheck aria-hidden="true" className="w-6 h-6 text-red-600" /> Admin Console
          </h1>
          <p className="text-xs sm:text-sm text-content-3 mt-2">User access, subscriptions and application activity.</p>
          {updatedAt && <p className="text-xs text-content-3 mt-1">Updated {updatedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</p>}
        </div>
        <button type="button" onClick={() => void load()} disabled={loading || busyId !== null} className={`${btn} shrink-0`}>
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && !grantFor && <div role="alert" className="text-xs border border-red-500/40 text-red-600 dark:text-red-400 rounded-lg p-3">{error}</div>}
      {notice && <div role="status" className="text-xs border border-emerald-500/40 text-emerald-600 rounded-lg p-3">{notice}</div>}

      {summary && (
        <section aria-label="Key performance indicators" className="space-y-3">
          <details className="group border border-line rounded-2xl bg-surface-1">
            <summary className="flex min-h-14 items-center gap-3 p-4 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              <Users aria-hidden="true" className="w-5 h-5 text-content-3 shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-content-1">Users and subscriptions</span>
                <span className="block text-xs text-content-3 mt-1">{summary.totalUsers.toLocaleString()} users · {summary.activeUsers7d.toLocaleString()} active in 7d · {summary.premiumUsers.toLocaleString()} subscribed</span>
              </span>
              <ChevronDown aria-hidden="true" className="w-4 h-4 shrink-0 text-content-3 group-open:rotate-180" />
            </summary>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-4 pb-4">
            <Stat label="Total users" value={summary.totalUsers} hint={`${summary.newUsers7d} new in 7d`} />
            <Stat label="Verified emails" value={summary.verifiedUsers} hint={`${summary.totalUsers - summary.verifiedUsers} unverified`} />
            <Stat label="Active 24h" value={summary.activeUsers24h} />
            <Stat label="Active 7d" value={summary.activeUsers7d} />
            <Stat label="Active 30d" value={summary.activeUsers30d} />
            <Stat label="Subscribed" value={summary.premiumUsers} />
            <Stat label="Free users" value={summary.freeUsers} />
            <Stat label="Suspended users" value={summary.suspendedUsers} />
            </div>
          </details>
          <details className="group border border-line rounded-2xl bg-surface-1">
            <summary className="flex min-h-14 items-center gap-3 p-4 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              <Activity aria-hidden="true" className="w-5 h-5 text-content-3 shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-content-1">Application usage</span>
                <span className="block text-xs text-content-3 mt-1">{summary.totalSessions.toLocaleString()} sessions · {summary.totalTransactions.toLocaleString()} transactions</span>
              </span>
              <ChevronDown aria-hidden="true" className="w-4 h-4 shrink-0 text-content-3 group-open:rotate-180" />
            </summary>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 px-4 pb-4">
            <Stat label="App sessions" value={summary.totalSessions} />
            <Stat label="Transactions" value={summary.totalTransactions} />
            <Stat label="Accounts" value={summary.totalAccounts} />
            <Stat label="Investments" value={summary.totalInvestments} />
            <Stat label="Loans" value={summary.totalLoans} />
            </div>
          </details>
          <p className="text-xs text-content-3 px-1">Activity is based on recorded app heartbeats; record counts reflect cloud data, not financial balances.</p>
        </section>
      )}

      <section aria-label="User directory" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-content-1">User directory</h2>
        <span role="status" className="text-xs text-content-3">{loading ? 'Loading users…' : `${visible.length} of ${users.length} users`}</span>
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <label className="relative flex-1">
          <span className="sr-only">Search users</span>
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-content-3" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email or user ID"
            className="w-full min-h-11 pl-9 pr-3 py-2 text-sm rounded-lg border border-line bg-surface-1 text-content-1"
          />
        </label>
        <select
          aria-label="Filter users"
          value={filter}
          onChange={(e) => setFilter(e.target.value as Filter)}
          className="min-h-11 px-3 py-2 text-sm rounded-lg border border-line bg-surface-1 text-content-1"
        >
          <option value="all">All users</option>
          <option value="active">Active (7d)</option>
          <option value="premium">Subscribed</option>
          <option value="free">Free</option>
          <option value="suspended">Suspended</option>
        </select>
        <select aria-label="Sort users" value={sort} onChange={(e) => setSort(e.target.value as Sort)}
          className="min-h-11 px-3 py-2 text-sm rounded-lg border border-line bg-surface-1 text-content-1">
          <option value="newest">Newest joined</option>
          <option value="activity">Recently active</option>
          <option value="sessions">Most sessions</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>
      {(query || filter !== 'all' || sort !== 'newest') && <button type="button" className={btn}
        onClick={() => { setQuery(''); setFilter('all'); setSort('newest'); }}>Reset search and filters</button>}

      <div aria-busy={loading} className="space-y-3">
        {visible.map((u) => {
          const self = u.userId === currentUserId;
          const busy = busyId !== null || loading;
          const active = Boolean(u.lastSeenAt) && Date.now() - new Date(u.lastSeenAt!).getTime() < ACTIVE_WINDOW_MS;
          return (
            <article key={u.userId} aria-label={u.displayName || u.email} className="border border-line rounded-2xl p-4 sm:p-5 bg-surface-1">
              <div className="flex items-start gap-3">
                <div aria-hidden="true" className="w-10 h-10 shrink-0 rounded-xl bg-surface-2 border border-line flex items-center justify-center text-sm font-bold text-content-2">
                  {(u.displayName || u.email).slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold text-content-1 break-words">
                    {u.displayName || u.email}
                  </h3>
                  <div className="text-xs text-content-3 break-all mt-1">{u.email}</div>
                  <div className="flex flex-wrap gap-2 mt-3 text-xs">
                    <span className={`px-2 py-1 rounded-md ${u.subscriptionActive ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-surface-2 text-content-2'}`}>{u.subscriptionActive ? (u.plan === 'lifetime' ? 'Lifetime' : 'Premium') : 'Free'}</span>
                    <span className="px-2 py-1 rounded-md bg-surface-2 text-content-2">{u.banned ? 'Suspended' : active ? 'Active in 7d' : 'No recent activity'}</span>
                    <span className="px-2 py-1 rounded-md bg-surface-2 text-content-2">{u.emailConfirmed ? 'Email verified' : 'Email unverified'}</span>
                    {u.isAdmin && <span className="px-2 py-1 rounded-md bg-red-600 text-white">Admin</span>}
                    {self && <span className="px-2 py-1 rounded-md bg-surface-2 text-content-2">You</span>}
                  </div>
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Field label="Last app activity">{fmtAgo(u.lastSeenAt)}</Field>
                <Field label="Sessions">{u.sessionCount.toLocaleString()}</Field>
                <Field label="Latest platform">{u.platform ?? 'Not recorded'}{u.appVersion ? ` · v${u.appVersion}` : ''}</Field>
                <Field label="Joined">{fmtDate(u.createdAt)}</Field>
              </dl>
              {busyId === u.userId && <p role="status" className="text-xs text-content-3 mt-3">Applying changes…</p>}
              <details className="group mt-4 border-t border-line">
                <summary className="flex min-h-11 items-center justify-between gap-2 pt-2 text-sm font-medium text-content-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                  User details <ChevronDown aria-hidden="true" className="w-4 h-4 group-open:rotate-180" />
                </summary>
                <div className="space-y-4 pt-3">
                  <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <Field label="User ID"><span className="break-all">{u.userId}</span></Field>
                    <Field label="Last sign-in">{u.lastSignInAt ? new Date(u.lastSignInAt).toLocaleString() : 'Never'}</Field>
                    <Field label="Last app activity (exact)">{u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : 'Not recorded'}</Field>
                    <Field label="Subscription expiry">{u.subscriptionActive ? (u.plan === 'lifetime' ? 'Never (lifetime)' : fmtDate(u.subscriptionExpiresAt)) : 'No active subscription'}</Field>
                  </dl>
                  <div>
                    <h4 className="text-xs font-semibold text-content-2 mb-3">Cloud records</h4>
                    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                      <Field label="Transactions">{u.transactionCount.toLocaleString()}</Field>
                      <Field label="Accounts">{u.accountCount.toLocaleString()}</Field>
                      <Field label="Investments">{u.investmentCount.toLocaleString()}</Field>
                      <Field label="Loans">{u.loanCount.toLocaleString()}</Field>
                    </dl>
                  </div>
                </div>
              </details>
              <details className="group mt-3 border-t border-line">
                <summary className="flex min-h-11 items-center justify-between gap-2 pt-2 text-sm font-medium text-content-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                  Manage user <ChevronDown aria-hidden="true" className="w-4 h-4 group-open:rotate-180" />
                </summary>
                <div className="flex flex-wrap gap-2 pt-3">
                  <button type="button" disabled={busy} onClick={() => { setGrantFor(u); setError(null); }} className={btn}>
                    <Gift className="w-3 h-3" /> Grant
                  </button>
                  {u.subscriptionActive && (
                    <button type="button" disabled={busy} onClick={() => run(u, () => revokeSubscription(u.userId), `Revoked subscription for ${u.email}`)} className={btn}>
                      <XCircle className="w-3 h-3" /> Revoke
                    </button>
                  )}
                  {!self && !u.isAdmin && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => run(u, () => setUserSuspended(u.userId, !u.banned), u.banned ? `Reinstated ${u.email}` : `Suspended ${u.email}`)}
                      className={btn}
                    >
                      {u.banned ? <><CheckCircle2 className="w-3 h-3" /> Reinstate</> : <><Ban className="w-3 h-3" /> Suspend</>}
                    </button>
                  )}
                  {!self && !u.isAdmin && (
                    <>
                      <button type="button" disabled={busy} onClick={() => setConfirmDelete({ user: u, mode: 'data', typed: '' })} className={btn}>
                        <Eraser className="w-3 h-3" /> Delete data
                      </button>
                      <button type="button" disabled={busy} onClick={() => setConfirmDelete({ user: u, mode: 'account', typed: '' })} className={`${btn} text-red-600`}>
                        <Trash2 className="w-3 h-3" /> Delete user
                      </button>
                    </>
                  )}
                </div>
                {(self || u.isAdmin) && <p className="text-xs text-content-3 mt-3">Suspension and deletion are unavailable for your account and administrators.</p>}
              </details>
            </article>
          );
        })}
        {!loading && !error && visible.length === 0 && <div className="border border-dashed border-line rounded-xl text-sm text-content-3 text-center py-8">
          {users.length === 0 ? 'No users yet.' : 'No users match. Try a different search or reset the filters.'}
        </div>}
      </div>
      </section>

      {confirmDelete && (
        <div role="dialog" aria-modal="true" aria-label="Confirm deletion" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-xl bg-surface-1 border border-line p-4 space-y-3">
            <div className="text-sm font-bold text-red-600">
              {confirmDelete.mode === 'data' ? 'Delete all user data' : 'Delete user permanently'}
            </div>
            <p className="text-[11px] text-content-2">
              {confirmDelete.mode === 'data'
                ? 'All transactions, accounts, categories, budgets, investments and loans of this user will be erased. The account stays.'
                : 'The account and every piece of its data will be erased. This cannot be undone.'}
            </p>
            <label className="block text-[11px] text-content-2">Type <b>{confirmDelete.user.email}</b> to confirm
              <input value={confirmDelete.typed} onChange={(e) => setConfirmDelete({ ...confirmDelete, typed: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface-1 text-content-1" />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(null)} className={btn}>Cancel</button>
              <button
                type="button"
                disabled={confirmDelete.typed.trim().toLowerCase() !== confirmDelete.user.email.toLowerCase()}
                onClick={() => void submitDelete()}
                className={`${btn} bg-red-600 text-white border-red-600`}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {grantFor && (
        <div role="dialog" aria-modal="true" aria-label="Grant subscription" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-xl bg-surface-1 border border-line p-4 space-y-3">
            <div className="text-sm font-bold text-content-1">Grant subscription</div>
            <div className="text-[11px] text-content-3 truncate">{grantFor.email}</div>
            {error && <div role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</div>}
            <label className="block text-[11px] text-content-2">Plan
              <select value={grant.plan} onChange={(e) => setGrant({ ...grant, plan: e.target.value as Grant['plan'] })}
                className="mt-1 w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface-1 text-content-1">
                <option value="premium">Premium (time-limited)</option>
                <option value="lifetime">Lifetime</option>
              </select>
            </label>
            {grant.plan === 'premium' && (
              <label className="block text-[11px] text-content-2">Days (extends current expiry)
                <input type="number" min={1} max={3650} value={grant.days} onChange={(e) => setGrant({ ...grant, days: e.target.value })}
                  className="mt-1 w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface-1 text-content-1" />
              </label>
            )}
            <label className="block text-[11px] text-content-2">Note (optional)
              <input maxLength={500} value={grant.note} onChange={(e) => setGrant({ ...grant, note: e.target.value })}
                className="mt-1 w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface-1 text-content-1" />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setGrantFor(null); setError(null); }} className={btn}>Cancel</button>
              <button type="button" onClick={() => void submitGrant()} className={`${btn} bg-slate-900 text-white dark:bg-white dark:text-black`}>Grant</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
