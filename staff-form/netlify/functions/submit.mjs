// Step 2: save the request for HR. PSN + Iqama/ID are checked again here,
// so nothing reaches HR unless they match. The Iqama is never stored.
import { configured, json, verifyStaff, insertSubmission } from '../../lib/staff.mjs';

const KINDS = new Set(['leave', 'permission', 'rejoining']);
const FIELDS = {
  leave: ['Request', 'Leave type', 'From date', 'To date', 'Half day', 'Reason', 'Contact number during leave', 'Covering colleague PSN'],
  permission: ['Request', 'Permission type', 'Date', 'From time', 'To time', 'Reason'],
  rejoining: ['Leave start date', 'Date returned to work', 'Notes'],
};

export default async (req) => {
  if (req.method !== 'POST') return json(405, { ok: false });
  if (!configured()) return json(500, { ok: false, error: 'not configured' });
  let b; try { b = await req.json(); } catch { return json(400, { ok: false }); }
  const kind = String(b?.kind || '');
  if (!KINDS.has(kind)) return json(400, { ok: false, error: 'type' });

  try {
    const v = await verifyStaff(b?.psn, b?.iqama);
    if (!v.ok) return json(200, { ok: false, error: 'mismatch' });

    const src = (b && typeof b.answers === 'object' && b.answers) || {};
    const answers = { PSN: v.employee.id };
    for (const k of FIELDS[kind]) answers[k] = String(src[k] ?? '').trim().slice(0, 1000);

    await insertSubmission({
      kind, psn_typed: String(b.psn || '').trim().slice(0, 20) || v.employee.id,
      employee_id: v.employee.id, verified: true, answers,
    });
    return json(200, { ok: true });
  } catch {
    return json(502, { ok: false, error: 'unavailable' });
  }
};

export const config = { path: '/api/submit' };
