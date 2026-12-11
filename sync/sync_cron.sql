-- Run this once in the Supabase SQL editor (ARC-603). Safe to run again.
--
-- Starts the GitHub Action "Sync Equipment Tracker & Dashboard Data"
-- (.github/workflows/sync-equipment-tracker-data.yml) every 30 minutes
-- from a Supabase scheduled job. GitHub's own schedule for that Action
-- only fires 1 to 4 times a day, so the Dashboard and Equipment Tracker
-- could show data up to a day old. GitHub's schedule stays on as a backup.
--
-- How it works: pg_cron calls lp_private.dispatch_equipment_sync() at :07
-- and :37 past each hour. The function reads a GitHub token from Supabase
-- Vault and asks GitHub (workflow_dispatch API, through pg_net) to run the
-- Action on main. The Action then does the sync exactly as before.
--
-- BEFORE running this, store the token in Vault (never in this repo):
--   1. GitHub > Settings > Developer settings > Fine-grained tokens >
--      Generate new token. Resource owner: CriticalArccx. Repository
--      access: only LaunchPad. Repository permissions: Actions = Read and
--      write (nothing else). Pick an expiry and note the date: the job
--      stops starting syncs when the token expires.
--   2. Supabase dashboard > Project Settings > Vault (or Integrations >
--      Vault) > Add new secret. Name: github_sync_dispatch_token.
--      Value: the token.
--   To replace it later, edit that secret's value in the same screen.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- A schema the API doesn't expose, so the browser (anon or signed-in
-- users) can't call the function and start syncs.
create schema if not exists lp_private;
revoke all on schema lp_private from public, anon, authenticated;

create or replace function lp_private.dispatch_equipment_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    tok text;
    req bigint;
begin
    select decrypted_secret into tok
    from vault.decrypted_secrets
    where name = 'github_sync_dispatch_token'
    limit 1;

    if tok is null or btrim(tok) = '' then
        raise warning 'lp_private.dispatch_equipment_sync: no github_sync_dispatch_token in Vault; sync not started';
        return null;
    end if;

    select net.http_post(
        url := 'https://api.github.com/repos/CriticalArccx/LaunchPad/actions/workflows/sync-equipment-tracker-data.yml/dispatches',
        body := jsonb_build_object('ref', 'main'),
        headers := jsonb_build_object(
            'Authorization', 'Bearer ' || btrim(tok),
            'Accept', 'application/vnd.github+json',
            'X-GitHub-Api-Version', '2022-11-28',
            'User-Agent', 'launchpad-sync-cron',
            'Content-Type', 'application/json'
        ),
        timeout_milliseconds := 10000
    ) into req;
    return req;
end;
$$;

revoke all on function lp_private.dispatch_equipment_sync() from public, anon, authenticated;

-- (Re)create the job. :07 and :37 so it doesn't land on the same minute as
-- GitHub's own */30 backup schedule.
select cron.unschedule(jobid) from cron.job where jobname = 'lp-equipment-sync-dispatch';
select cron.schedule(
    'lp-equipment-sync-dispatch',
    '7,37 * * * *',
    $$select lp_private.dispatch_equipment_sync()$$
);

-- ---------- Checks (read-only; run any time) ----------
-- The job:
--   select jobid, jobname, schedule, active from cron.job where jobname = 'lp-equipment-sync-dispatch';
-- Its last runs (status 'succeeded' means the request was sent):
--   select start_time, status, return_message from cron.job_run_details
--   where jobid = (select jobid from cron.job where jobname = 'lp-equipment-sync-dispatch')
--   order by start_time desc limit 10;
-- GitHub's answers (204 = the Action was started; 401/403 = token missing
-- the Actions permission or expired; 404 = token can't see the repo):
--   select created, status_code, left(content::text, 200) from net._http_response
--   order by created desc limit 10;
-- Then GitHub > Actions > "Sync Equipment Tracker & Dashboard Data" shows a
-- run started by workflow_dispatch about every 30 minutes.
--
-- To stop it:
--   select cron.unschedule('lp-equipment-sync-dispatch');
