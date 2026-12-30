// =============================================================================
// form-intake: receives one staff request from the Google Form script
// =============================================================================
// Flow: staff submits the Google Form → the form's Apps Script posts here
// → we check PSN + Iqama/ID against employees → insert one row into
// staff_form_submissions (without the Iqama) → reply { ok, verified }.
// On ok the script deletes the response from Google, so no Iqama stays there.
//
// Env vars (Netlify → Site configuration → Environment variables):
//   SUPABASE_SERVICE_ROLE_KEY  Supabase secret key (sb_secret_...) or the legacy
//                              service_role key (Supabase → Settings → API Keys).
//                              Needed because the table has no insert policy
//                              and employees' Iqama must be read server side.
//   FORM_INTAKE_SECRET         any long random text; the same value goes in
//                              the Apps Script (Script properties).
//   VITE_SUPABASE_URL          already set for the site.
// =============================================================================

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SECRET       = process.env.FORM_INTAKE_SECRET || '';

// New Supabase secret keys (sb_secret_...) go in the apikey header only;
// they are not JWTs, so they must not be sent as a Bearer token. The
// legacy service_role key (a JWT) uses both headers.
const H = () => (SERVICE_KEY.startsWith('sb_secret_')
  ? { apikey: SERVICE_KEY, 'Content-Type': 'application/json' }
  : { apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json' });

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

const KINDS = { leave: 'leave', permission: 'permission', rejoining: 'rejoining' };

// Same rule as the paste box: PSNs are not all "H" + 5 digits.
function resolvePsn(raw, ids) {
  const t = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return '';
  if (ids.has(t)) return t;
  const d = t.replace(/\D/g, '');
  if (!d) return '';
  return ['H' + d.padStart(5, '0'), 'H' + d, d, d.padStart(6, '0')].find(c => ids.has(c)) || '';
}

export default async (req) => {
  if (req.method !== 'POST') return json(405, { ok: false, error: 'POST only' });
  if (!SUPABASE_URL || !SERVICE_KEY || !SECRET) return json(500, { ok: false, error: 'Intake is not configured' });

  let body;
  try { body = await req.json(); } catch { return json(400, { ok: false, error: 'Bad JSON' }); }
  if (!body || body.secret !== SECRET) return json(401, { ok: false, error: 'Not allowed' });

  const kind = KINDS[String(body.kind || '').toLowerCase()];
  if (!kind) return json(400, { ok: false, error: 'Unknown request type' });

  const psnTyped = String(body.psn || '').trim().slice(0, 20);
  const idDigits = String(body.iqama || '').replace(/\D/g, '');
  const answers  = (body.answers && typeof body.answers === 'object') ? body.answers : {};
  // Never keep anything that looks like the Iqama in the answers.
  for (const k of Object.keys(answers)) {
    if (/iqama|national id|^id\b|id number/i.test(k)) delete answers[k];
    else answers[k] = String(answers[k] ?? '').slice(0, 1000);
  }

  // Check PSN + Iqama/ID against active staff
  let employeeId = null, verified = false;
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/employees?select=id,iqama_id,national_id,employment_status', { headers: H() });
    const emps = r.ok ? await r.json() : [];
    const ids = new Set(emps.map(e => e.id));
    const psn = resolvePsn(psnTyped, ids);
    const emp = emps.find(e => e.id === psn);
    if (emp) {
      employeeId = emp.id;
      const onFile = [emp.iqama_id, emp.national_id].map(v => String(v || '').replace(/\D/g, '')).filter(Boolean);
      verified = idDigits.length >= 8 && onFile.includes(idDigits) && emp.employment_status === 'active';
    }
  } catch (e) {
    return json(502, { ok: false, error: 'Could not reach the staff records' });
  }

  const row = {
    source_response_id: body.responseId ? String(body.responseId).slice(0, 200) : null,
    kind, psn_typed: psnTyped || '-', employee_id: employeeId, verified, answers,
  };
  const ins = await fetch(SUPABASE_URL + '/rest/v1/staff_form_submissions', {
    method: 'POST',
    headers: { ...H(), Prefer: 'return=minimal,resolution=ignore-duplicates' },
    body: JSON.stringify(row),
  });
  if (!ins.ok) {
    const t = await ins.text().catch(() => '');
    return json(502, { ok: false, error: 'Could not save: ' + t.slice(0, 200) });
  }
  return json(200, { ok: true, verified });
};

export const config = { path: '/api/form-intake' };
