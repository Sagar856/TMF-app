import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { isTotpCode, normalizeTotpCode, sanitizeTotpInput, sessionNeedsTwoStep } from './twoStep';

const token = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
const verified = { status: 'verified' };

test('only sessions with a verified factor below aal2 need the authenticator step', () => {
  assert.equal(sessionNeedsTwoStep(null), false);
  assert.equal(sessionNeedsTwoStep({ access_token: token({ aal: 'aal1' }), user: { factors: [] } }), false);
  assert.equal(sessionNeedsTwoStep({ access_token: token({ aal: 'aal1' }), user: { factors: [{ status: 'unverified' }] } }), false);
  assert.equal(sessionNeedsTwoStep({ access_token: token({ aal: 'aal1' }), user: { factors: [verified] } }), true);
  // Claims whose base64url form needs '-'/'_' and padding still decode.
  assert.equal(sessionNeedsTwoStep({ access_token: token({ aal: 'aal2', name: '~~~>>>???' }), user: { factors: [verified] } }), false);
  // An unreadable token fails closed.
  assert.equal(sessionNeedsTwoStep({ access_token: 'not-a-jwt', user: { factors: [verified] } }), true);
});

test('authenticator codes accept pasted separators but only six digits', () => {
  assert.equal(sanitizeTotpInput(' 12-34 56 78'), '123456');
  assert.equal(normalizeTotpCode('123 456'), '123456');
  assert.equal(isTotpCode('123456'), true);
  assert.equal(isTotpCode('12345'), false);
  assert.equal(isTotpCode('12345a'), false);
});

const readSql = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const functionDefinition = (sql: string, name: string) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}()`);
  const grant = `GRANT EXECUTE ON FUNCTION public.${name}() TO authenticated;`;
  const end = sql.indexOf(grant, start);
  assert.ok(start >= 0 && end > start, `${name} definition`);
  return sql.slice(start, end + grant.length);
};

test('the standalone two-step migration matches the base schema', () => {
  const schema = readSql('supabase_schema.sql');
  const migration = readSql('supabase_mfa.sql');
  for (const name of ['mfa_satisfied', 'has_verified_email', 'delete_own_account']) {
    assert.equal(functionDefinition(migration, name), functionDefinition(schema, name), name);
  }
  for (const policy of readSql('supabase_financial_sync.sql').match(/CREATE POLICY[\s\S]*?;/g) ?? []) {
    assert.match(policy, /USING \([^;]*has_verified_email\(\)[^;]*WITH CHECK \([^;]*has_verified_email\(\)/);
  }
});

test('real finance policies and RPCs reject password-only sessions after TOTP enrollment', async () => {
  const db = new PGlite();
  const owner = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';
  const unconfirmed = '00000000-0000-0000-0000-000000000003';
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
      CREATE TABLE auth.mfa_factors (id text PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE, status text NOT NULL);
      INSERT INTO auth.users VALUES ('${owner}', 'owner@example.test', now()),
        ('${other}', 'other@example.test', now()), ('${unconfirmed}', 'new@example.test', NULL);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
        AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt() ->> 'sub')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
    `);
    // PGlite does not need the unused uuid-ossp extension; policies/functions are unmodified.
    await db.exec(readSql('supabase_schema.sql').replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";', ''));
    for (const script of ['supabase_transaction_sync.sql', 'supabase_background_payments.sql',
      'supabase_financial_sync.sql', 'supabase_pending_notifications.sql']) await db.exec(readSql(script));
    await db.exec(readSql('supabase_mfa.sql'));
    await db.exec(readSql('supabase_mfa.sql'));
    await db.exec('SET ROLE authenticated');

    const as = async (sub: string, aal: string | null) => {
      await db.query("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, aal })]);
    };
    const bank = { id: 'bank', name: 'Synthetic Bank', bank_name: 'Bank', type: 'Bank', account_number_last4: '1234', balance: 100 };
    const tx = { id: 'tx', title: 'Synthetic', amount: 10, type: 'debit', category: 'Food',
      subcategory: 'General', date: '2026-01-01', account_id: 'bank', kind: 'expense' };
    const sync = () => db.query('SELECT public.sync_financial_state($1::jsonb, $2::jsonb, $3::jsonb, $4, $5::uuid, 1)',
      [JSON.stringify([bank]), JSON.stringify([tx]), '[]', 'a'.repeat(64), owner]);
    const snapshot = () => db.query('SELECT public.fetch_financial_state($1::uuid)', [owner]);
    const payment = () => db.query('SELECT public.add_notification_payment($1::jsonb, $2::uuid)',
      [JSON.stringify({ ...tx, id: 'tx_native_payment', accountId: 'bank' }), owner]);
    const rows = async (table: string) => (await db.query(`SELECT * FROM public.${table}`)).rows;
    await as(owner, 'aal1');
    await sync();
    await db.exec(`
      INSERT INTO public.categories (id, name, type) VALUES ('food', 'Food', 'expense');
      INSERT INTO public.investments (id, name, type, date) VALUES ('investment', 'Synthetic', 'Other', '2026-01-01');
      INSERT INTO public.loans (id, title, person_or_bank, type) VALUES ('loan', 'Synthetic', 'Bank', 'loan');
      INSERT INTO public.user_settings (id) VALUES ('settings');
      INSERT INTO public.user_preferences (preferences) VALUES ('{"theme":"light"}');
      INSERT INTO public.pending_notifications (id) VALUES ('pending');
    `);
    const tables = ['transactions', 'financial_accounts', 'categories', 'investments', 'loans',
      'user_settings', 'user_preferences', 'pending_notifications', 'financial_sync_epochs', 'financial_sync_receipts'];
    for (const table of tables) assert.equal((await rows(table)).length, 1, `unenrolled owner reads ${table}`);

    await db.exec('RESET ROLE');
    await db.exec(`INSERT INTO auth.mfa_factors VALUES ('pending', '${owner}', 'unverified')`);
    await db.exec('SET ROLE authenticated');
    await snapshot();

    await db.exec('RESET ROLE');
    await db.exec(`UPDATE auth.mfa_factors SET status = 'verified' WHERE id = 'pending'`);
    await db.exec('SET ROLE authenticated');
    // No JWT refresh: server-side enrollment must immediately block the old password session.
    for (const aal of ['aal1', null]) {
      await as(owner, aal);
      for (const table of tables) assert.equal((await rows(table)).length, 0, `${aal} cannot read ${table}`);
      for (const table of tables.slice(0, 8)) {
        assert.equal((await db.query(`UPDATE public.${table} SET user_id = user_id RETURNING user_id`)).rows.length, 0);
        assert.equal((await db.query(`DELETE FROM public.${table} RETURNING user_id`)).rows.length, 0);
      }
      await assert.rejects(db.exec("INSERT INTO public.categories (id, name, type) VALUES ('blocked', 'Blocked', 'expense')"), { code: '42501' });
      for (const operation of [
        snapshot, sync, payment,
        () => db.query('SELECT public.sync_transactions($1::jsonb)', [JSON.stringify([{ ...tx, sync_revision: 1, category: 'Shopping' }])]),
        () => db.query('SELECT public.delete_transactions($1::jsonb)', [JSON.stringify([{ id: tx.id, sync_revision: 1 }])]),
        () => db.query('SELECT public.delete_financial_accounts($1::jsonb, $2::uuid, 1)', [JSON.stringify([{ id: bank.id, sync_revision: 1 }]), owner]),
        () => db.query('SELECT public.reset_financial_state($1::uuid)', [owner]),
        () => db.query('SELECT public.reset_own_transactions()'),
      ]) await assert.rejects(operation(), /Verified account authentication required/);
      await assert.rejects(db.query("SELECT public.sync_pending_notifications('[]')"), /Verified account authentication required/);
      await assert.rejects(db.query('SELECT public.delete_own_account()'), /Two-step verification required/);
    }

    await as(owner, 'aal2');
    for (const table of tables) assert.equal((await rows(table)).length, 1, `blocked writes preserved ${table}`);
    await snapshot();
    await sync(); // AAL2 can replay the committed receipt.
    await payment();
    await payment();
    assert.equal((await rows('transactions')).length, 2, 'background Add stays idempotent with AAL2');
    const balances = await db.query<{ balance: number }>('SELECT balance::float8 AS balance FROM public.financial_accounts');
    assert.equal(balances.rows[0].balance, 90);

    for (const [user, aal] of [[other, 'aal1'], [other, 'aal2'], [unconfirmed, 'aal2']]) {
      await as(user, aal);
      assert.equal((await rows('transactions')).length, 0, 'AAL2 does not bypass ownership/email confirmation');
      await assert.rejects(snapshot(), { code: '42501' });
    }
    await as(owner, 'aal2');
    await db.query('SELECT public.delete_own_account()');
    await db.exec('RESET ROLE');
    for (const table of tables) {
      assert.equal((await db.query(`SELECT * FROM public.${table} WHERE user_id = $1`, [owner])).rows.length, 0, `AAL2 deletion cascades ${table}`);
    }
  } finally {
    await db.close();
  }
});
