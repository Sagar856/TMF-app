-- Two-step verification (authenticator app / TOTP) enforcement.
-- Apply in the SQL Editor after supabase_schema.sql, then re-run
-- supabase_financial_sync.sql so its metadata policies also require AAL2.
-- Safe to re-run. The function definitions must stay identical to
-- supabase_schema.sql (a drift test compares them).
--
-- Accounts without a verified authenticator factor are unaffected. Once a
-- factor is verified, every RLS policy and RPC that calls has_verified_email()
-- requires an AAL2 session, so a stolen password alone cannot read or change
-- financial data, and the account cannot be deleted without the code.
begin;

-- Opt-in two-step verification: once an account has a verified authenticator
-- factor, its session must reach AAL2 before any financial data is reachable.
CREATE OR REPLACE FUNCTION public.mfa_satisfied()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    OR NOT EXISTS (
      SELECT 1 FROM auth.mfa_factors
      WHERE user_id = auth.uid() AND status = 'verified'
    );
$$;
REVOKE ALL ON FUNCTION public.mfa_satisfied() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mfa_satisfied() TO authenticated;

-- A JWT alone is not sufficient: the current account must still exist and
-- have a confirmed email. Confirm email must also be enabled in Auth settings.
-- Accounts with two-step verification also need an AAL2 session.
CREATE OR REPLACE FUNCTION public.has_verified_email()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = auth.uid() AND email IS NOT NULL AND email_confirmed_at IS NOT NULL
  ) AND public.mfa_satisfied();
$$;
REVOKE ALL ON FUNCTION public.has_verified_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_verified_email() TO authenticated;

-- Self-service deletion: the caller cannot supply another user's ID.
-- All app tables reference auth.users with ON DELETE CASCADE.
CREATE OR REPLACE FUNCTION public.delete_own_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := auth.uid();
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NOT public.mfa_satisfied() THEN
    RAISE EXCEPTION 'Two-step verification required';
  END IF;
  DELETE FROM auth.users WHERE id = caller;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_own_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_own_account() TO authenticated;

commit;
