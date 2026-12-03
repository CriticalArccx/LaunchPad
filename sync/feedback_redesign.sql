-- Feedback, ArcLab redesign (ARC-532). Run once in the Supabase SQL editor
-- AFTER sync/feedback.sql; safe to re-run.
--
-- The redesigned Feedback screen asks for the Cx phase, the system or asset,
-- what the issue holds up (impact) and a recommendation, and adds a status
-- (New, Under review, Planned, Released, Closed) and votes.
--
-- Everything stays append-only:
--   * The new fields are columns on launchpad_feedback, covered by the same
--     guard as the old ones (an edit is a new version, never an overwrite).
--   * Status changes are rows in launchpad_feedback_status; the newest row
--     for a post is its status. Only the project's admins can add one.
--   * A vote is a row in launchpad_feedback_votes; taking a vote back stamps
--     retracted_at on your own row. Votes are never deleted.
-- Status and votes point at the FIRST version of a post (its thread), so
-- they carry over when the post is edited.

alter table public.launchpad_feedback add column if not exists cx_phase text;
alter table public.launchpad_feedback add column if not exists asset text;
alter table public.launchpad_feedback add column if not exists impact_note text;
alter table public.launchpad_feedback add column if not exists recommendation text;

-- Same guard as sync/feedback.sql, now also covering the new columns.
create or replace function public.lp_feedback_guard()
returns trigger
language plpgsql
as $$
begin
    if (new.project_key, new.type, new.area, new.title, new.details, new.impact,
        new.context, new.submitted_by, new.submitted_by_company, new.created_at,
        new.supersedes_id, new.cx_phase, new.asset, new.impact_note, new.recommendation)
       is distinct from
       (old.project_key, old.type, old.area, old.title, old.details, old.impact,
        old.context, old.submitted_by, old.submitted_by_company, old.created_at,
        old.supersedes_id, old.cx_phase, old.asset, old.impact_note, old.recommendation) then
        raise exception 'Feedback is append-only: save an edit as a new version instead.';
    end if;
    if old.superseded_at is not null and new.superseded_at is distinct from old.superseded_at then
        raise exception 'This feedback has already been superseded.';
    end if;
    if old.archived_at is not null and
       (new.archived_at is distinct from old.archived_at or new.archived_by is distinct from old.archived_by) then
        raise exception 'This feedback has already been archived.';
    end if;
    return new;
end $$;

-- ---------- Status ----------
create table if not exists public.launchpad_feedback_status (
    id           bigint generated always as identity primary key,
    project_key  text not null,
    feedback_id  bigint not null references public.launchpad_feedback (id),
    status       text not null check (status in ('New', 'Under review', 'Planned', 'Released', 'Closed')),
    note         text,
    set_by       text not null default lower(auth.email()),
    created_at   timestamptz not null default now()
);
create index if not exists launchpad_feedback_status_idx
    on public.launchpad_feedback_status (project_key, feedback_id, created_at desc);

alter table public.launchpad_feedback_status enable row level security;

drop policy if exists "Project members can read feedback status" on public.launchpad_feedback_status;
create policy "Project members can read feedback status" on public.launchpad_feedback_status
    for select to authenticated
    using (public.lp_project_role(project_key) is not null);

drop policy if exists "Project admins can set feedback status" on public.launchpad_feedback_status;
create policy "Project admins can set feedback status" on public.launchpad_feedback_status
    for insert to authenticated
    with check (lower(set_by) = lower(auth.email())
                and public.lp_project_role(project_key) = 'admin'
                -- the post must belong to the same project
                and exists (select 1 from public.launchpad_feedback f
                             where f.id = feedback_id and f.project_key = launchpad_feedback_status.project_key));
-- No update or delete policies: a status row is never changed.

-- ---------- Votes ----------
create table if not exists public.launchpad_feedback_votes (
    id            bigint generated always as identity primary key,
    project_key   text not null,
    feedback_id   bigint not null references public.launchpad_feedback (id),
    voter         text not null default lower(auth.email()),
    created_at    timestamptz not null default now(),
    retracted_at  timestamptz
);
-- One live vote per person per post.
create unique index if not exists launchpad_feedback_votes_live
    on public.launchpad_feedback_votes (feedback_id, lower(voter)) where retracted_at is null;

-- A vote row only ever changes by being retracted, once.
create or replace function public.lp_feedback_vote_guard()
returns trigger
language plpgsql
as $$
begin
    if (new.project_key, new.feedback_id, new.voter, new.created_at)
       is distinct from (old.project_key, old.feedback_id, old.voter, old.created_at) then
        raise exception 'Votes are append-only: retract this vote and add a new one instead.';
    end if;
    if old.retracted_at is not null and new.retracted_at is distinct from old.retracted_at then
        raise exception 'This vote has already been retracted.';
    end if;
    return new;
end $$;

drop trigger if exists lp_feedback_vote_guard on public.launchpad_feedback_votes;
create trigger lp_feedback_vote_guard
    before update on public.launchpad_feedback_votes
    for each row execute function public.lp_feedback_vote_guard();

alter table public.launchpad_feedback_votes enable row level security;

drop policy if exists "Project members can read feedback votes" on public.launchpad_feedback_votes;
create policy "Project members can read feedback votes" on public.launchpad_feedback_votes
    for select to authenticated
    using (public.lp_project_role(project_key) is not null);

drop policy if exists "Project members can vote" on public.launchpad_feedback_votes;
create policy "Project members can vote" on public.launchpad_feedback_votes
    for insert to authenticated
    with check (lower(voter) = lower(auth.email())
                and public.lp_project_role(project_key) is not null
                -- the post must belong to the same project
                and exists (select 1 from public.launchpad_feedback f
                             where f.id = feedback_id and f.project_key = launchpad_feedback_votes.project_key));

drop policy if exists "Voters can retract their own vote" on public.launchpad_feedback_votes;
create policy "Voters can retract their own vote" on public.launchpad_feedback_votes
    for update to authenticated
    using (lower(voter) = lower(auth.email()))
    with check (lower(voter) = lower(auth.email()));

-- Check (read-only): the new columns, both tables' policies and the triggers.
select column_name from information_schema.columns
 where table_name = 'launchpad_feedback' and column_name in ('cx_phase', 'asset', 'impact_note', 'recommendation');
select tablename, policyname, cmd from pg_policies
 where tablename in ('launchpad_feedback_status', 'launchpad_feedback_votes') order by tablename, cmd;
