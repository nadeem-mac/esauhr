// Shared server-side helpers for the staff request site.
// Runs only inside Netlify functions; nothing here reaches the browser.
//
// Env vars on the staff-form Netlify site:
//   SUPABASE_URL               https://<project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  Supabase secret key (sb_secret_...) or legacy service_role

const URL_ = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export const configured = () => Boolean(URL_ && KEY);

// New sb_secret_ keys are not JWTs: apikey header only.
export const headers = (extra = {}) => ({
  apikey: KEY,
  ...(KEY.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + KEY }),
  'Content-Type': 'application/json',
  ...extra,
});

export const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

// Same PSN rule as HR's paste box: not every PSN is "H" + 5 digits.
function resolvePsn(raw, ids) {
  const t = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return '';
  if (ids.has(t)) return t;
  const d = t.replace(/\D/g, '');
  if (!d) return '';
  return ['H' + d.padStart(5, '0'), 'H' + d, d, d.padStart(6, '0')].find(c => ids.has(c)) || '';
}

// Returns { ok, employee } where ok means PSN + Iqama/ID belong to the same
// active staff member. Never says which part was wrong.
export async function verifyStaff(psnRaw, idRaw) {
  const idDigits = String(idRaw || '').replace(/\D/g, '');
  if (!/^[12]\d{9}$/.test(idDigits)) return { ok: false };
  const r = await fetch(URL_ + '/rest/v1/employees?select=id,name,iqama_id,national_id,employment_status', { headers: headers() });
  if (!r.ok) throw new Error('staff lookup failed');
  const emps = await r.json();
  const psn = resolvePsn(psnRaw, new Set(emps.map(e => e.id)));
  const emp = emps.find(e => e.id === psn);
  if (!emp || emp.employment_status !== 'active') return { ok: false };
  const onFile = [emp.iqama_id, emp.national_id].map(v => String(v || '').replace(/\D/g, '')).filter(Boolean);
  if (!onFile.includes(idDigits)) return { ok: false };
  return { ok: true, employee: { id: emp.id, name: emp.name } };
}

export async function insertSubmission(row) {
  const r = await fetch(URL_ + '/rest/v1/staff_form_submissions', {
    method: 'POST',
    headers: headers({ Prefer: 'return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error('save failed: ' + (await r.text().catch(() => '')).slice(0, 200));
}
