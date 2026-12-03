-- ARC-480 / ARC-507: put every finished Scribe guide into the Trainings table.
-- Run once in the Supabase SQL editor, after sync/trainings.sql; safe to re-run.
--
-- Append-only (as sync/trainings.sql describes): nothing is updated or deleted.
-- A guide that replaces one of the seven original Scribes is inserted as a new
-- version with supersedes_id pointing at the current version of the old one;
-- every other guide is a new row. A guide already in the table (same share
-- link and screen) is skipped.
--
-- Not included yet (no Scribe posted): ARC-484 accept an invite, ARC-497 Asset
-- Attributes, ARC-505 Navigation Menu and project access, ARC-508 update
-- equipment. Add those on the Trainings page when they're done.

with guides (title, slug, screen, section, aud, ord, replaces_slug) as (values
    ('Create your account and PIN', 'How_To_Register_And_Verify_Your_LaunchPad_Account__Gd_7W2vkSXaj_b9xMnbuuw', 'signin', null, 'everyone', 1, null),
    ('Reset a forgotten PIN', 'How_to_Reset_Your_LaunchPad_PIN__P0QRzUKaTh6NpiovtJub6A', 'signin', null, 'everyone', 2, null),
    ('Pick a project and request access', 'Requesting_Access_To_a_new_LaunchPad_Project__mjQesHSsSQOJ1v8gtuFdlA', 'picker', null, 'everyone', 1, 'Requesting_Access_To_A_New_LaunchPad_Project__mjQesHSsSQOJ1v8gtuFdlA'),
    ('How to navigate LaunchPad', 'General_LaunchPad_Navigation___og-1EuxTq-BJXm3qYIFsQ', 'nav', null, 'signed_in', 1, null),
    ('Schedule tour: views and buttons', 'Navigating_Launchpad_Schedule_ViewsButtons__D7BwZdnwRUGOUQpxiErMQw', 'schedule', null, 'signed_in', 1, 'Managing_Critical_Arc_Launchpad_Schedule_Views__D7BwZdnwRUGOUQpxiErMQw'),
    ('Add activities to the Schedule', 'Adding_Activities_in_LaunchPad__DZ3tQ7ohSu6D4-QXUFaD4Q', 'schedule', null, 'signed_in', 2, 'Managing_Daily_Schedule_Activities_and_Asset_Assignments__pTzsOTWJTsm2jCAdlAU4HA'),
    ('Work with Schedule items and export', 'Navigating_Launchpad_Schedule_Export__ig0Df0IATsGKV6y2-dg9gA', 'schedule', null, 'signed_in', 3, 'How_to_Export_Launchpad_Activity_Reports__lP7sBefDSAe8Zkgx7eU6iA'),
    ('Getting around the Dashboard', 'Navigating_LaunchPad_Dashboard__pCJc4WykRWaSBpRY_FdS4g', 'dashboard', null, 'signed_in', 1, 'How_To_Navigate_The_KPI_Dashboard__o9CHagCtTWyRNvEXyggKgA'),
    ('Work with and export the Dashboard', 'How_to_Export_LaunchPad_Dashboard_Information__k2odemcmTuy2hSGMj7NKQA', 'dashboard', null, 'signed_in', 2, null),
    ('Getting around The Bridge', 'Navigating_LaunchPad_Bridge_Module__vqEyhyPFSMqooAob_my_Lw', 'bridge', null, 'signed_in', 1, null),
    ('Work with and export The Bridge', 'Exporting_Launchpad_Bridge_Data__tgbqX2jeQ8-vweFA5oCEIA', 'bridge', null, 'signed_in', 2, null),
    ('Getting around the Equipment Status Tracker', 'How_to_Navigate_LaunchPad_Equipment_Status_Tracker_Module__a8W8AtKdQbebEovA65GqcQ', 'equipment', null, 'signed_in', 1, 'How_to_Navigate_Equipment_Status_Tracker__Qv2TsgaERlG3B550sMuAVg'),
    ('Filter and export the Equipment Status Tracker', 'How_to_Generate_a_Report_for_the_LaunchPad_Equipment_Status_Tracker_Module__zrPSmtQJTYuvJNG8j7YIIg', 'equipment', null, 'signed_in', 2, 'How_To_Filter_Assets_And_Export_Reports_To_PDF__VxLiZFDQSUWgyVAmV2OgaA'),
    ('Getting around the Tamper Seal Log', 'How_to_Navigate_LaunchPad_Tamper_Seal_Log__fZNSxORJTNqy7jBCvakb6w', 'seals', null, 'signed_in', 1, null),
    ('Work with, approve and export the Tamper Seal Log', 'How_to_Export_LaunchPad_Tamper_Seal_Log__B6Kg_Zy2T12jdjVEvROHbw', 'seals', null, 'signed_in', 2, null),
    ('Request approval to break a seal', 'How_To_Submit_A_Seal_Break_Request___mI_1pGaQJ20Xi50-N14AA', 'sealform', 'break-request', 'signed_in', 1, null),
    ('Log a seal you have broken', 'How_To_Log_Broken_Asset_Seals__qfIhI773SMSVYkN3tVf78A', 'sealform', 'break-seals', 'signed_in', 1, null),
    ('Mark work complete and ready for reseal', 'How_To_Notify_For_Asset_Resealing_In_Launchpad__1qg6X7_zRwGuKjsM4Fv1mA', 'sealform', 'work-completed', 'signed_in', 1, null),
    ('Getting around Feedback', 'Navigating_the_Launchpad_Feedback_Module__RfNHSUB7RwmlPNwCVzhPlg', 'feedback', 'page', 'signed_in', 1, null),
    ('Send feedback', 'How_to_Submit_Feedback_for_LaunchPad__2wxi3HUJTzqw39o7ZUpNow', 'feedback', 'send', 'signed_in', 1, null)
),
-- Current versions only: rows no other row supersedes.
current_rows as (
    select t.* from public.launchpad_trainings t
     where not exists (select 1 from public.launchpad_trainings s where s.supersedes_id = t.id)
)
insert into public.launchpad_trainings (title, scribe_url, screen_key, section_key, audience, sort_order, status, supersedes_id, created_by)
select g.title, 'https://scribehow.com/shared/' || g.slug, g.screen, g.section, g.aud, g.ord, 'active',
       (select c.id from current_rows c where c.scribe_url = 'https://scribehow.com/shared/' || g.replaces_slug order by c.id desc limit 1),
       'system'
  from guides g
 where not exists (select 1 from current_rows c
                    where c.scribe_url = 'https://scribehow.com/shared/' || g.slug and c.screen_key = g.screen);

-- Check (read-only): the current, active trainings by screen. Expect 20 rows.
select t.screen_key, t.section_key, t.sort_order, t.title, t.audience
  from public.launchpad_trainings t
 where t.status = 'active'
   and not exists (select 1 from public.launchpad_trainings s where s.supersedes_id = t.id)
 order by t.screen_key, t.section_key nulls first, t.sort_order;
