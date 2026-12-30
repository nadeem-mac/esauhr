// ──────────────────────────────────────────────────────────────────────
//  StaffRosterCard
//
//  Admin/HR headcount export: the full active staff roster split into
//  SAUDI vs NON-SAUDI, sorted by gender then name, with full details
//  (PSN, nationality, gender, department, location, join date, email,
//  status). Reads the live `employees` roster passed from AppShell, so
//  the counts always reflect the current headcount.
//
//  Gated to Bashaier (H94830) and Nadeem (H94152) on the attendance view.
//  (Nadeem 2026-06-08)
// ──────────────────────────────────────────────────────────────────────

import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, Loader2, Users } from 'lucide-react';
import ExcelJS from 'exceljs';
import { isActiveEmployee, LOCATION_LABELS } from '../lib/leaveLogic.js';

const fmtDate = (d) => {
  if (!d) return '';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d).slice(0, 10);
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const isSaudi = (nat) => /saudi/i.test(String(nat || ''));
const genderOf = (g) => {
  const s = String(g || '').trim().toLowerCase();
  if (s.startsWith('f')) return 'Female';
  if (s.startsWith('m')) return 'Male';
  return 'Unspecified';
};

export default function StaffRosterCard({ employees = [], me }) {
  const [busy, setBusy] = useState(false);

  // Map an employee row to the roster shape used by the sheet builder.
  const mapEmp = (e) => ({
    id: e.id,
    name: String(e.name || '').replace(/\s+/g, ' ').trim(),
    nationality: e.nationality_full || e.nationality || '-',
    gender: genderOf(e.gender),
    department: e.department || '-',
    location: e.location || '-',
    join_date: e.join_date || '',
    email: e.email || '',
    status: e.status || e.employment_status || 'active',
    saudi: isSaudi(e.nationality_full || e.nationality),
  });

  // Active roster (drops inactive/departed/terminated + pre-joining).
  const roster = useMemo(() => (employees || [])
    .filter(e => e && e.id && e.name)
    .filter(e => isActiveEmployee(e) && e.status !== 'pre_joining')
    .map(mapEmp), [employees]);

  // Inactive roster (deactivated / departed / terminated).
  const inactiveRoster = useMemo(() => (employees || [])
    .filter(e => e && e.id && e.name)
    .filter(e => !isActiveEmployee(e))
    .map(mapEmp), [employees]);

  const buildGroups = (rosterList) => {
    const order = ['Female', 'Male', 'Unspecified'];
    const byLocDeptName = (a, b) =>
      String(a.location || '').localeCompare(String(b.location || '')) ||
      String(a.department || '').localeCompare(String(b.department || '')) ||
      String(a.nationality || '').localeCompare(String(b.nationality || '')) ||
      a.name.localeCompare(b.name);
    const bucket = (saudi) => order
      .map(g => ({ gender: g, list: rosterList.filter(r => r.saudi === saudi && r.gender === g).sort(byLocDeptName) }))
      .filter(b => b.list.length);
    const saudi = bucket(true);
    const nonSaudi = bucket(false);
    const count = (bs) => bs.reduce((n, b) => n + b.list.length, 0);
    return {
      saudi, nonSaudi,
      saudiCount: count(saudi), nonSaudiCount: count(nonSaudi),
      saudiF: rosterList.filter(r => r.saudi && r.gender === 'Female').length,
      saudiM: rosterList.filter(r => r.saudi && r.gender === 'Male').length,
      nonF: rosterList.filter(r => !r.saudi && r.gender === 'Female').length,
      nonM: rosterList.filter(r => !r.saudi && r.gender === 'Male').length,
      total: rosterList.length,
    };
  };

  const groups = useMemo(() => buildGroups(roster), [roster]);
  const inactiveGroups = useMemo(() => buildGroups(inactiveRoster), [inactiveRoster]);

  async function handleExport() {
    setBusy(true);
    try {
      const wb = new ExcelJS.Workbook();
      const HEADERS = ['#', 'Employee name', 'PSN', 'Nationality', 'Gender', 'Department', 'Location', 'Joined', 'Email', 'Status'];
      const NCOL = HEADERS.length;

      const GREEN = 'FF0F4C2A', GREY = 'FF6B7280';
      const border = { top: { style: 'thin', color: { argb: 'FFE5E7EB' } }, bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } }, left: { style: 'thin', color: { argb: 'FFE5E7EB' } }, right: { style: 'thin', color: { argb: 'FFE5E7EB' } } };

      // Shared sheet builder — used for both ACTIVE and INACTIVE.
      const addRosterSheet = (sheetName, grp, { titleLabel, totalWord, accent, tab }) => {
        const ws = wb.addWorksheet(sheetName, {
          views: [{ state: 'frozen', ySplit: 5 }],
          pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '5:5',
            margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 } },
          headerFooter: { oddFooter: '&L&8Evergreen Shipping Agency Saudi Co. (L.L.C), HR Department&R&8Page &P of &N' },
        });
        ws.properties.tabColor = { argb: tab };
        // Baby-pink header (black text) = Bashaier's signature on what she exports.
        const hPink = me?.id === 'H94830';
        const accentC = hPink ? 'FFF7C5D0' : accent;
        const accentFg = hPink ? 'FF0A0A0A' : 'FFFFFFFF';

        // Plain company header (Nadeem 30 Dec 2026: must read like a normal
        // company document). Row 1 company, row 2 report name and date,
        // row 3 headcount with Saudi / Non-Saudi share, row 4 spacer.
        const pct = (n) => (grp.total ? `${((n / grp.total) * 100).toFixed(1)}%` : '0%');
        ws.mergeCells(1, 1, 1, NCOL);
        const t = ws.getCell(1, 1);
        t.value = 'Evergreen Shipping Agency Saudi Co. (L.L.C)';
        t.font = { bold: true, size: 14, color: { argb: 'FF0F4C2A' } };
        t.alignment = { horizontal: 'center', vertical: 'middle' };
        ws.getRow(1).height = 22;

        ws.mergeCells(2, 1, 2, NCOL);
        const st = ws.getCell(2, 1);
        st.value = titleLabel;
        st.font = { bold: true, size: 11, color: { argb: 'FF1F1B16' } };
        st.alignment = { horizontal: 'center', vertical: 'middle' };
        ws.getRow(2).height = 18;

        const summary = [
          ['Total staff', String(grp.total)],
          ['Saudi', `${grp.saudiCount} (${pct(grp.saudiCount)})`],
          ['Non-Saudi', `${grp.nonSaudiCount} (${pct(grp.nonSaudiCount)})`],
        ];
        // Three merged boxes across the sheet: A-C, D-F, G-J
        const spans = [[1, 3], [4, 6], [7, NCOL]];
        summary.forEach(([label, val], i) => {
          const [c1, c2] = spans[i];
          ws.mergeCells(3, c1, 3, c2);
          const c = ws.getCell(3, c1);
          c.value = { richText: [
            { text: `${label}: `, font: { size: 11, color: { argb: 'FF1F1B16' } } },
            { text: val, font: { size: 11, bold: true, color: { argb: 'FF1F1B16' } } },
          ] };
          c.alignment = { horizontal: 'center', vertical: 'middle' };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
          c.border = border;
        });
        ws.getRow(3).height = 18;
        ws.getRow(4).height = 6; // spacer

        // Column header (row 5, frozen)
        const hr = ws.getRow(5);
        HEADERS.forEach((h, i) => {
          const c = hr.getCell(i + 1);
          c.value = h;
          c.font = { bold: true, color: { argb: accentFg } };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accentC } };
          c.alignment = { horizontal: i === 1 || i === 8 ? 'left' : 'center', vertical: 'middle' };
          c.border = border;
        });
        hr.height = 20;

        let r = 6; let seq = 0;
        const sectionBand = (label, fill) => {
          ws.mergeCells(r, 1, r, NCOL);
          const c = ws.getCell(r, 1);
          c.value = label;
          c.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
          c.alignment = { horizontal: 'left', vertical: 'middle' };
          ws.getRow(r).height = 18;
          r += 1;
        };
        const writeRows = (list) => {
          for (const e of list) {
            seq += 1;
            const vals = [seq, e.name, e.id, String(e.nationality || '-').toUpperCase(), e.gender, e.department, e.location, fmtDate(e.join_date), e.email, e.status];
            const row = ws.getRow(r);
            vals.forEach((v, i) => {
              const c = row.getCell(i + 1);
              c.value = v;
              c.alignment = { horizontal: i === 1 || i === 8 ? 'left' : 'center', vertical: 'middle' };
              c.border = border;
              c.font = { size: 10, color: { argb: 'FF1F1B16' } };
            });
            if (seq % 2 === 0) row.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAFAF9' } }; });
            r += 1;
          }
        };

        if (grp.total === 0) {
          ws.mergeCells(r, 1, r, NCOL);
          const c = ws.getCell(r, 1);
          c.value = `No ${totalWord} staff.`;
          c.font = { italic: true, size: 10, color: { argb: 'FF6B7280' } };
          c.alignment = { horizontal: 'left' };
          r += 1;
        } else {
          // Sorted by location, then department, then name (A to Z), with a
          // band per location (Nadeem 30 Dec 2026). Nationality stays as a
          // column and the Saudi / Non-Saudi share is in the header.
          const everyone = [...grp.saudi, ...grp.nonSaudi].flatMap(b => b.list)
            .sort((a, b) => String(a.location || '').localeCompare(String(b.location || ''))
              || String(a.department || '').localeCompare(String(b.department || ''))
              || String(a.name || '').localeCompare(String(b.name || '')));
          const byLoc = new Map();
          everyone.forEach(e => { const k = e.location || '-'; if (!byLoc.has(k)) byLoc.set(k, []); byLoc.get(k).push(e); });
          for (const [loc, list] of byLoc) {
            sectionBand(`${LOCATION_LABELS[loc] || loc} (${list.length})`, accent);
            writeRows(list);
          }
        }

        const widths = [5, 34, 9, 14, 11, 14, 12, 13, 38, 11];
        widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
      };

      const today = fmtDate(new Date());
      addRosterSheet('ACTIVE', groups, {
        titleLabel: `Staff List as of ${today}`,
        totalWord: 'active', accent: GREEN, tab: GREEN,
      });
      addRosterSheet('INACTIVE', inactiveGroups, {
        titleLabel: `Former Staff as of ${today}`,
        totalWord: 'inactive', accent: GREY, tab: GREY,
      });

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ESAU_Staff_Details_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (e) {
      console.error('Roster export failed', e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border bg-white p-4" style={{ borderColor: 'var(--border-soft)' }}>
      <div className="flex items-center gap-2 mb-1">
        <Users className="w-4 h-4" style={{ color: '#0F4C2A' }} />
        <h3 className="text-sm font-semibold" style={{ color: '#1F1B16' }}>Staff roster - nationality &amp; gender</h3>
      </div>
      <p className="text-xs mb-3" style={{ color: '#1F1B16' }}>
        Active headcount: <strong>{groups.total}</strong> &nbsp;·&nbsp;
        Saudi <strong>{groups.saudiCount}</strong> (F {groups.saudiF} / M {groups.saudiM}) &nbsp;·&nbsp;
        Non-Saudi <strong>{groups.nonSaudiCount}</strong> (F {groups.nonF} / M {groups.nonM})
      </p>
      <button
        type="button"
        onClick={handleExport}
        disabled={busy || groups.total === 0}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition disabled:opacity-50"
        style={{ background: '#107C41', color: '#FFFFFF' }}>
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
        Export roster (Excel)
      </button>
    </div>
  );
}
