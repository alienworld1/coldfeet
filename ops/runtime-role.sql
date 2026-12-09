-- Create the LOGIN coldfeet_app with a unique password separately before applying.
begin;
revoke all on schema coldfeet from public, anon, authenticated;
revoke all on all tables in schema coldfeet from public, anon, authenticated;
grant usage on schema coldfeet to coldfeet_app;
grant select, insert on coldfeet.actors, coldfeet.charts, coldfeet.cooldowns, coldfeet.decisions, coldfeet.evidence_checks,
  coldfeet.freeze_requests, coldfeet.jobs, coldfeet.market_cache, coldfeet.observations,
  coldfeet.participations, coldfeet.rate_buckets, coldfeet.resolutions, coldfeet.sessions, coldfeet.wallet_jobs
  to coldfeet_app;
grant update (last_active_at) on coldfeet.actors to coldfeet_app;
grant update (last_used_at, expires_at) on coldfeet.sessions to coldfeet_app;
grant update (state, run_at, attempts, first_failed_at, lease_token, lease_until, last_error)
  on coldfeet.jobs to coldfeet_app;
grant update (state, run_at, lease_token, lease_until, interruptions, progress) on coldfeet.wallet_jobs to coldfeet_app;
grant update (ended_early_at) on coldfeet.participations to coldfeet_app;
grant update (series) on coldfeet.charts to coldfeet_app;
grant update (reflection, revealed_at, final, adherence, reported_action, reported_at)
  on coldfeet.decisions to coldfeet_app;
grant delete on coldfeet.cooldowns to coldfeet_app;
grant update (count) on coldfeet.rate_buckets to coldfeet_app;
grant update (assets, expires_at) on coldfeet.market_cache to coldfeet_app;
commit;
