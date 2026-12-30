import React, { useEffect, useState } from 'react';
import CuteButterfly from './CuteButterfly.jsx';
import { directGet } from '../supabaseClient.js';
import { dailyMessage } from '../lib/dailyMessage.js';

// =============================================================================
// BashaierHero — welcome banner at the top of Bashaier's home dashboard
// (H94830 only). Greeting + date + her daily affirmation (🦋), a resting
// butterfly illustration, and three quick chips:
//   • decisions waiting  → opens Reviews
//   • staff out today    → scrolls to the daily digest card
//   • Sehhaty certs pending (stage = pending_certificate) → digest card
// Counts for the first two come from the parent (same numbers the rest of
// the dashboard uses); the cert count is fetched here.
// =============================================================================

export default function BashaierHero({ pendingCount = 0, outTodayCount = 0, onGoToReviews, formRequestCount = 0 }) {
  const [certCount, setCertCount] = useState(null);
  const msg = React.useMemo(() => dailyMessage(), []);

  const now = new Date();
  const hr = now.getHours();
  const period = hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening';
  const dateStr = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  useEffect(() => {
    let cancelled = false;
    directGet('leave_requests', 'select=id&stage=eq.pending_certificate', { timeoutMs: 8000 })
      .then(r => { if (!cancelled) setCertCount(Array.isArray(r) ? r.length : 0); })
      .catch(() => { if (!cancelled) setCertCount(0); });
    return () => { cancelled = true; };
  }, []);

  const toDigest = () => {
    const el = document.getElementById('hr-landing-card');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const toFormRequests = () => {
    const el = document.getElementById('staff-form-requests');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const chips = [
    ...(formRequestCount > 0 ? [{ n: formRequestCount, label: ['new staff', 'request' + (formRequestCount === 1 ? '' : 's')], onClick: toFormRequests, blink: true }] : []),
    { n: pendingCount, label: ['decision' + (pendingCount === 1 ? '' : 's'), 'waiting'], onClick: onGoToReviews },
    { n: outTodayCount, label: ['staff out', 'today'], onClick: toDigest },
    { n: certCount ?? '…', label: ['Sehhaty cert' + (certCount === 1 ? '' : 's'), 'pending'], onClick: toDigest },
  ];

  const isAr = msg.lang === 'ar';

  return (
    <section className="bh-hero" aria-label="Welcome">
      <style>{`
        .bh-hero{position:relative;overflow:hidden;border-radius:20px;
          background:linear-gradient(120deg,#FFF6F0 0%,#FBE7EE 55%,#F7D6E2 100%);
          border:1px solid #F1CFDB;padding:32px 32px 26px;
          display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:20px;align-items:center}
        .bh-hero h1{font-family:Fraunces,serif;font-weight:600;font-size:clamp(30px,4.5vw,46px);line-height:1.05;margin:0;color:#1F1B16}
        .bh-date{font-size:14px;margin:8px 0 16px;color:#1F1B16}
        .bh-msg{font-family:Fraunces,serif;font-style:italic;font-size:19px;line-height:1.4;color:#993556;margin:0 0 20px;max-width:36ch}
        .bh-chips{display:flex;flex-wrap:wrap;gap:10px}
        @keyframes bh-pulse{0%,100%{box-shadow:0 0 0 0 rgba(212,83,126,.6),0 0 16px 2px rgba(212,83,126,.3);border-color:#D4537E;background:#FFF}
          50%{box-shadow:0 0 0 9px rgba(212,83,126,0),0 0 28px 8px rgba(212,83,126,.45);border-color:#D4537E;background:#FBE7EE}}
        .bh-blink{animation:bh-pulse 1.2s ease-in-out infinite;border-width:2px}
        .bh-blink b{color:#D4537E}
        @media (prefers-reduced-motion: reduce){.bh-blink{animation:none}}
        .bh-chip{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #F1CFDB;border-radius:14px;
          padding:10px 14px;min-height:44px;cursor:pointer;text-align:left;transition:transform .2s,box-shadow .2s}
        .bh-chip:hover{transform:translateY(-2px);box-shadow:0 8px 20px rgba(153,53,86,.14)}
        .bh-chip b{font-family:Fraunces,serif;font-size:24px;line-height:1;color:#993556}
        .bh-chip span{font-size:13px;line-height:1.25;color:#1F1B16}
        .bh-art{display:flex;justify-content:center}
        .bh-art svg{max-width:100%;height:auto;animation:bhBob 4s ease-in-out infinite}
        @keyframes bhBob{50%{transform:translateY(-10px) rotate(-3deg)}}
        @media(max-width:720px){.bh-hero{grid-template-columns:1fr;padding:24px 18px}.bh-art{order:-1}.bh-art svg{width:140px}}
      `}</style>
      <div>
        <h1>Good {period}, Bashaier</h1>
        <div className="bh-date">{dateStr}</div>
        <p className="bh-msg" style={isAr ? { direction: 'rtl', textAlign: 'right', fontFamily: '"Segoe UI", Tahoma, serif' } : undefined}>
          "{msg.text}" 🦋
        </p>
        <div className="bh-chips">
          {chips.map((c, i) => (
            <button key={i} type="button" className={'bh-chip' + (c.blink ? ' bh-blink' : '')} onClick={c.onClick}>
              <b>{c.n}</b><span>{c.label[0]}<br />{c.label[1]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="bh-art"><CuteButterfly size={220} /></div>
    </section>
  );
}
