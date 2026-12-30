-- =============================================================================
-- Lock the staff list away from the public key (30 Dec 2026)
-- =============================================================================
-- Before: anyone with the public (anon) key, which is inside the website
-- itself, could read every column of employees, including Iqama numbers,
-- national IDs, dates of birth, phone numbers and e-mails.
--
-- After: the public key can only see PSN and name (needed by the
-- "request a PIN" screen before sign-in) and cannot change anything.
-- Signed-in users are not affected by this script.
-- The daily Sehhaty reminder job now uses the private server key.
-- =============================================================================

revoke select, insert, update, delete on public.employees from anon;
grant select (id, name) on public.employees to anon;

-- Check 1: what the public key can still read (should list only id and name)
select column_name
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'employees'
  and grantee = 'anon' and privilege_type = 'SELECT'
order by column_name;
