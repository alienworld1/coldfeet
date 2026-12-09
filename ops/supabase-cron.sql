-- Apply as the migration owner on Supabase after setting both Vault secrets.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;

create table if not exists coldfeet.worker_dispatch (
  singleton boolean primary key default true check (singleton),
  last_dispatch_at timestamptz not null
);
revoke all on table coldfeet.worker_dispatch from public, anon, authenticated;

create or replace function coldfeet.dispatch_due_expiry()
returns void
language plpgsql
set search_path = ''
as $$
declare
  worker_url text;
  worker_secret text;
  automation_bypass text;
  request_headers jsonb;
begin
  if not exists (
    select 1 from coldfeet.jobs where state = 'pending' and run_at <= statement_timestamp()
    union all
    select 1 from coldfeet.jobs where state = 'leased' and lease_until <= statement_timestamp()
    union all
    select 1 from coldfeet.wallet_jobs j where (
      (j.state = 'pending' and j.run_at <= statement_timestamp())
      or (j.state = 'leased' and j.lease_until <= statement_timestamp())
    ) and not exists (
      select 1 from coldfeet.wallet_jobs prior where prior.participation_id = j.participation_id
      and prior.sequence < j.sequence and prior.state <> 'complete'
    )
  ) then
    return;
  end if;

  select decrypted_secret into strict worker_url
  from vault.decrypted_secrets where name = 'coldfeet_worker_url';
  select decrypted_secret into strict worker_secret
  from vault.decrypted_secrets where name = 'coldfeet_worker_secret';
  if worker_url !~ '^https://[a-zA-Z0-9.-]+/api/internal/worker$'
      or worker_secret !~ '^[0-9a-fA-F]{64}$' then
    raise exception 'ColdFeet worker configuration is invalid';
  end if;
  select decrypted_secret into automation_bypass
  from vault.decrypted_secrets where name = 'coldfeet_vercel_automation_bypass';
  request_headers := jsonb_build_object(
    'Authorization', 'Bearer ' || worker_secret,
    'Content-Type', 'application/json'
  );
  if automation_bypass is not null then
    request_headers := request_headers || jsonb_build_object('x-vercel-protection-bypass', automation_bypass);
  end if;

  insert into coldfeet.worker_dispatch (last_dispatch_at)
  values (clock_timestamp())
  on conflict (singleton) do update
    set last_dispatch_at = excluded.last_dispatch_at
    where worker_dispatch.last_dispatch_at <= excluded.last_dispatch_at - interval '9 seconds';
  if found then
    perform net.http_post(
      url := worker_url,
      headers := request_headers,
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  end if;
end;
$$;
revoke execute on function coldfeet.dispatch_due_expiry() from public, anon, authenticated;

create or replace function coldfeet.cleanup()
returns void
language sql
set search_path = ''
as $$
  delete from coldfeet.cooldowns c using coldfeet.participations p, coldfeet.actors a
    where p.cooldown_id = c.id and p.actor_id = a.id and a.last_active_at < now() - interval '180 days';
  delete from coldfeet.actors where last_active_at < now() - interval '180 days';
  delete from coldfeet.sessions where expires_at < now();
  delete from coldfeet.rate_buckets where minute < floor(extract(epoch from now()) / 60) - 60;
  delete from coldfeet.market_cache where expires_at < now();
  delete from cron.job_run_details where end_time < now() - interval '7 days'
    and jobid in (select jobid from cron.job where jobname in ('coldfeet-expiry', 'coldfeet-cleanup'));
$$;
revoke execute on function coldfeet.cleanup() from public, anon, authenticated;

do $$
begin
  if (
    select count(distinct name) from vault.decrypted_secrets
    where (name = 'coldfeet_worker_url' and decrypted_secret ~ '^https://[a-zA-Z0-9.-]+/api/internal/worker$')
       or (name = 'coldfeet_worker_secret' and decrypted_secret ~ '^[0-9a-fA-F]{64}$')
  ) <> 2 then
    raise exception 'Set the ColdFeet URL and bearer secret in Vault before enabling Cron';
  end if;
end;
$$;
select cron.schedule('coldfeet-expiry', '10 seconds', 'select coldfeet.dispatch_due_expiry()');
select cron.schedule('coldfeet-cleanup', '13 3 * * *', 'select coldfeet.cleanup()');
commit;
