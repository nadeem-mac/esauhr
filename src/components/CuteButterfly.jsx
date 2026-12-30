import React from 'react';

// =============================================================================
// CuteButterfly — Bashaier's mascot (replaces the 🧚 fairy, Dec 2026).
// Inline SVG so it looks identical on every device (emoji vary by OS).
// `flapMs` sets wing speed: slow for the resting hero, fast when flying.
// Wing flap is a CSS scaleX on each wing group; disabled under
// prefers-reduced-motion by the global rule in index.css.
// =============================================================================

export default function CuteButterfly({ size = 200, flapMs = 900, face = true, className = '', style }) {
  const wing = (fillTop, fillBottom) => (
    <>
      <path d="M98 100 C70 40 18 46 22 92 C25 122 62 124 98 108Z" fill={fillTop} />
      <path d="M98 108 C66 116 40 140 54 162 C68 182 92 158 98 124Z" fill={fillBottom} />
      <circle cx="52" cy="84" r="10" fill="#fff" opacity=".7" />
      <circle cx="66" cy="140" r="6" fill="#fff" opacity=".7" />
    </>
  );
  // Class name carries the speed so a fast flying butterfly and the slow
  // resting one on the same page don't override each other's keyframes.
  const wc = `cb-w-${flapMs}`;
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} aria-hidden="true" className={className} style={style}>
      <style>{`
        .${wc}{transform-origin:100px 105px;animation:cbFlap ${flapMs}ms ease-in-out infinite}
        @keyframes cbFlap{50%{transform:scaleX(.82)}}
      `}</style>
      <g className={wc}>{wing('#F48FB1', '#F8BBD0')}</g>
      <g transform="translate(200 0) scale(-1 1)">
        <g className={wc} style={{ animationDelay: '40ms' }}>{wing('#F06292', '#F48FB1')}</g>
      </g>
      <rect x="93" y="76" width="14" height="78" rx="7" fill="#6D2840" />
      <circle cx="100" cy="72" r="13" fill="#6D2840" />
      {face && (
        <>
          <circle cx="95" cy="70" r="2.6" fill="#fff" />
          <circle cx="105" cy="70" r="2.6" fill="#fff" />
          <path d="M95 78 q5 4 10 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
          <circle cx="90" cy="76" r="2.4" fill="#F8BBD0" />
          <circle cx="110" cy="76" r="2.4" fill="#F8BBD0" />
        </>
      )}
      <path d="M95 60 C90 44 84 40 80 38" stroke="#6D2840" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <circle cx="80" cy="38" r="3.5" fill="#6D2840" />
      <path d="M105 60 C110 44 116 40 120 38" stroke="#6D2840" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <circle cx="120" cy="38" r="3.5" fill="#6D2840" />
    </svg>
  );
}
