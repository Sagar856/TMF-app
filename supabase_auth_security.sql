-- Apply in the SQL Editor BEFORE enabling the Send Email Hook. Not a client RPC.
begin;
drop function if exists public.registration_email_exists(text);
create schema if not exists minarth_auth_private;
revoke all on schema minarth_auth_private from public, anon, authenticated;

create table if not exists minarth_auth_private.daily_mail (
  utc_day date not null,
  recipient_digest text not null,
  bucket text not null check (bucket in ('otp', 'reset')),
  request_ids text[] not null,
  primary key (utc_day, recipient_digest, bucket)
);
alter table minarth_auth_private.daily_mail enable row level security;
revoke all on minarth_auth_private.daily_mail from public, anon, authenticated;

create or replace function public.reserve_auth_email(
  recipient_digest text, mail_bucket text, delivery_id text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  today date := (statement_timestamp() at time zone 'UTC')::date;
  cap integer := case mail_bucket when 'otp' then 5 when 'reset' then 3 end;
  reserved boolean;
begin
  if cap is null or recipient_digest is null or recipient_digest !~ '^[a-f0-9]{64}$'
     or delivery_id is null or delivery_id !~ '^[a-zA-Z0-9_-]{1,128}$' then
    raise exception 'Invalid quota request';
  end if;
  -- Bound work on the send path; stale days are not required for enforcement.
  delete from minarth_auth_private.daily_mail where ctid in (
    select stale.ctid from minarth_auth_private.daily_mail stale
    where stale.utc_day < today order by stale.utc_day limit 32 for update skip locked
  );
  -- ON CONFLICT locks the bucket; the predicate is rechecked after concurrent writers.
  -- An Auth retry of the same signed event uses the same Resend idempotency key.
  insert into minarth_auth_private.daily_mail as q values (today, recipient_digest, mail_bucket, array[delivery_id])
  on conflict on constraint daily_mail_pkey do update set request_ids =
    case when delivery_id = any(q.request_ids) then q.request_ids else array_append(q.request_ids, delivery_id) end
    where delivery_id = any(q.request_ids) or cardinality(q.request_ids) < cap
  returning true into reserved;
  return coalesce(reserved, false);
end;
$$;
revoke all on function public.reserve_auth_email(text,text,text) from public, anon, authenticated;
grant execute on function public.reserve_auth_email(text,text,text) to service_role;
commit;
