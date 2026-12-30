// Step 1 of the staff request form: do PSN and Iqama/ID belong together?
// Replies { ok: true, firstName } or { ok: false } (same reply for any wrong part).
import { configured, json, verifyStaff } from '../../lib/staff.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json(405, { ok: false });
  if (!configured()) return json(500, { ok: false, error: 'not configured' });
  let b; try { b = await req.json(); } catch { return json(400, { ok: false }); }
  try {
    const v = await verifyStaff(b?.psn, b?.iqama);
    if (!v.ok) {
      // Small delay on a miss makes guessing slow.
      await new Promise(r => setTimeout(r, 800));
      return json(200, { ok: false });
    }
    const first = String(v.employee.name || '').trim().split(/\s+/)[0] || '';
    return json(200, { ok: true, firstName: first.charAt(0) + first.slice(1).toLowerCase() });
  } catch {
    return json(502, { ok: false, error: 'unavailable' });
  }
};

export const config = { path: '/api/check' };
