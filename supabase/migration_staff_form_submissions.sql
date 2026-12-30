-- =============================================================================
-- Staff requests from the Google Form (30 Dec 2026)
-- =============================================================================
-- Staff fill a Google Form (leave, permission or rejoining). The form's
-- script posts each answer to the Netlify function `form-intake`, which
-- checks PSN + Iqama/ID against employees and inserts one row here, then
-- the script deletes the response from Google so no Iqama is kept there.
--
-- The Iqama/ID is NEVER stored in this table. Only the PSN typed, whether
-- the check passed, and the request answers.
--
-- Bashaier sees new rows (blinking card), reviews and saves them through
-- the same checked save as the Logbook paste box, then emails the PDF.
--
-- Writes come only from the Netlify function (service role key). Portal
-- users can read and update only if they are admin or HR reviewer.
-- =============================================================================

create table if not exists staff_form_submissions (
  id                  bigserial primary key,
  created_at          timestamptz not null default now(),
  source_response_id  text unique,                 -- Google response id, stops duplicates
  kind                text not null check (kind in ('leave', 'permission', 'rejoining')),
  psn_typed           text not null,               -- exactly what the staff typed
  employee_id         text references employees(id),
  verified            boolean not null default false,  -- PSN + Iqama/ID matched an active staff
  answers             jsonb not null default '{}'::jsonb,
  status              text not null default 'new' check (status in ('new', 'saved', 'rejected')),
  reviewed_at         timestamptz,
  reviewed_by         text references employees(id),
  record_table        text,                        -- leave_requests / permission_requests
  record_id           text,
  note                text
);

create index if not exists staff_form_submissions_status_idx
  on staff_form_submissions (status, created_at desc);

alter table staff_form_submissions enable row level security;

drop policy if exists sfs_hr_select on staff_form_submissions;
create policy sfs_hr_select on staff_form_submissions
  for select to authenticated
  using (exists (
    select 1 from employees e
    where e.auth_user_id = auth.uid() and (e.is_admin or e.is_hr_reviewer)
  ));

drop policy if exists sfs_hr_update on staff_form_submissions;
create policy sfs_hr_update on staff_form_submissions
  for update to authenticated
  using (exists (
    select 1 from employees e
    where e.auth_user_id = auth.uid() and (e.is_admin or e.is_hr_reviewer)
  ))
  with check (true);

-- No insert/delete policy: only the service role (Netlify function) inserts.

-- Live updates for the blinking notice on Bashaier's dashboard
do $$
begin
  alter publication supabase_realtime add table staff_form_submissions;
exception when duplicate_object then null;
end $$;

-- Check
select count(*) as rows_now from staff_form_submissions;
