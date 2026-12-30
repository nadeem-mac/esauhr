-- =============================================================================
-- migration_staff_form_submissions.sql
--
-- Public "HR forms" page (/hr-forms): staff submit a vacation / leave
-- request, a permission request or a rejoining report without logging in
-- to the portal. They identify themselves with PSN + Iqama / National ID,
-- which must match the employees table.
--
-- Submissions land in staff_form_submissions (status 'new'). Bashaier
-- (HR) sees them in the "Staff form submissions" card on her dashboard
-- and, with one click, logs them into the real tables (same shape as a
-- Logbook manual entry) and downloads the printable form.
--
-- Security: the anon key can NOT read or write the table directly. The
-- three security-definer functions below re-check PSN + Iqama on every
-- call and return only the minimum needed (name, department, location,
-- leave types, the staff's own open leaves). Signed-in portal users
-- (authenticated role) can read and update submissions.
--
-- Idempotent; safe to re-run. No BEGIN/COMMIT (SQL editor wraps it).
-- =============================================================================

create table if not exists public.staff_form_submissions (
  id            uuid primary key default gen_random_uuid(),
  form_type     text not null check (form_type in ('leave','permission','rejoining')),
  employee_id   text not null references public.employees(id) on delete cascade,
  payload       jsonb not null default '{}'::jsonb,
  status        text not null default 'new' check (status in ('new','logged','dismissed')),
  submitted_at  timestamptz not null default now(),
  processed_at  timestamptz,
  processed_by  text references public.employees(id),
  record_id     text,
  note          text
);
create index if not exists idx_sfs_status on public.staff_form_submissions(status, submitted_at desc);
create index if not exists idx_sfs_emp    on public.staff_form_submissions(employee_id);

alter table public.staff_form_submissions enable row level security;
drop policy if exists "sfs_read_auth"   on public.staff_form_submissions;
drop policy if exists "sfs_update_auth" on public.staff_form_submissions;
create policy "sfs_read_auth"   on public.staff_form_submissions for select to authenticated using (true);
create policy "sfs_update_auth" on public.staff_form_submissions for update to authenticated using (true) with check (true);
revoke all on public.staff_form_submissions from anon;

-- Realtime so the HR inbox updates live.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname='supabase_realtime' and schemaname='public'
                   and tablename='staff_form_submissions') then
    alter publication supabase_realtime add table public.staff_form_submissions;
  end if;
end $$;

-- Helper: PSN + Iqama match (digits only, case/space tolerant). Active staff only.
create or replace function public._sfs_match(p_psn text, p_iqama text)
returns public.employees
language sql stable security definer set search_path = public as $$
  select e.* from public.employees e
  where upper(trim(e.id)) = upper(trim(p_psn))
    and coalesce(e.employment_status,'active') = 'active'
    and regexp_replace(coalesce(e.iqama_id,''),'\D','','g') <> ''
    and regexp_replace(coalesce(e.iqama_id,''),'\D','','g') = regexp_replace(coalesce(p_iqama,''),'\D','','g')
  limit 1;
$$;
revoke all on function public._sfs_match(text,text) from public, anon, authenticated;

-- 1) Verify identity. Returns null when PSN + Iqama don't match.
create or replace function public.staff_form_verify(p_psn text, p_iqama text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.employees;
begin
  e := public._sfs_match(p_psn, p_iqama);
  if e.id is null then return null; end if;
  return jsonb_build_object(
    'id', e.id, 'name', e.name, 'department', e.department, 'location', e.location,
    'leave_types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name), '[]'::jsonb)
                    from public.leave_types t),
    'open_leaves', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', r.id, 'leave_type_id', r.leave_type_id,
                        'start_date', r.start_date, 'end_date', r.end_date) order by r.start_date desc), '[]'::jsonb)
                    from public.leave_requests r
                    where r.employee_id = e.id
                      and (r.stage = 'approved' or r.status = 'approved')
                      and r.actual_return_date is null
                      and r.start_date <= current_date
                      and r.end_date >= current_date - 60)
  );
end $$;

-- 2) Submit a form. Re-verifies, validates type, stores the payload.
create or replace function public.staff_form_submit(p_psn text, p_iqama text, p_type text, p_payload jsonb)
returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare e public.employees; new_id uuid;
begin
  e := public._sfs_match(p_psn, p_iqama);
  if e.id is null then raise exception 'PSN and Iqama do not match our records'; end if;
  if p_type not in ('leave','permission','rejoining') then raise exception 'Unknown form type'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then raise exception 'Missing form details'; end if;
  insert into public.staff_form_submissions (form_type, employee_id, payload)
  values (p_type, e.id, p_payload) returning id into new_id;
  return new_id;
end $$;

grant execute on function public.staff_form_verify(text,text)              to anon, authenticated;
grant execute on function public.staff_form_submit(text,text,text,jsonb)   to anon, authenticated;

notify pgrst, 'reload schema';

-- Check: how many active staff can use the form (need an Iqama on file)
select count(*) filter (where regexp_replace(coalesce(iqama_id,''),'\D','','g') <> '') as with_iqama,
       count(*) filter (where regexp_replace(coalesce(iqama_id,''),'\D','','g') = '')  as missing_iqama
from public.employees where coalesce(employment_status,'active') = 'active';
