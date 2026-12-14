import { useId } from 'react';

/**
 * Original illustrations for the landing page: the hero lantern and the three chapter pieces.
 * All decorative (aria-hidden): the text next to each says everything they show.
 */

/** Ids for gradients and clip paths, unique per render (useId's colons don't belong in url(#…)). */
function useSvgId() {
  return useId().replace(/[^a-zA-Z0-9_-]/g, '');
}

/** Brass lantern with dark glass, one warm flame and the pool of light it throws. */
export function HeroLantern({ className }: { className?: string }) {
  const p = useSvgId();
  const u = (name: string) => `url(#${p}${name})`;
  return (
    <svg className={className} viewBox="0 0 260 380" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`${p}halo`} cx="130" cy="196" r="128" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffb547" stopOpacity="0.42" />
          <stop offset="0.45" stopColor="#ffb547" stopOpacity="0.1" />
          <stop offset="1" stopColor="#ffb547" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${p}pool`}>
          <stop offset="0" stopColor="#ffb547" stopOpacity="0.5" />
          <stop offset="0.55" stopColor="#ffb547" stopOpacity="0.14" />
          <stop offset="1" stopColor="#ffb547" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${p}brass`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#6f4a1b" />
          <stop offset="0.28" stopColor="#b8822f" />
          <stop offset="0.5" stopColor="#eebc6a" />
          <stop offset="0.72" stopColor="#b8822f" />
          <stop offset="1" stopColor="#6f4a1b" />
        </linearGradient>
        <linearGradient id={`${p}brassV`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f1c374" />
          <stop offset="0.45" stopColor="#c28b39" />
          <stop offset="1" stopColor="#7a521f" />
        </linearGradient>
        <radialGradient id={`${p}glass`} cx="130" cy="198" r="118" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6b4314" />
          <stop offset="0.35" stopColor="#2b1e12" />
          <stop offset="0.75" stopColor="#121722" />
          <stop offset="1" stopColor="#0b0f16" />
        </radialGradient>
        <radialGradient id={`${p}glow`} cx="130" cy="196" r="54" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffd88f" stopOpacity="0.85" />
          <stop offset="0.4" stopColor="#ffb547" stopOpacity="0.32" />
          <stop offset="1" stopColor="#ffb547" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${p}flame`} cx="0.5" cy="0.72" r="0.62">
          <stop offset="0" stopColor="#fffaf0" />
          <stop offset="0.35" stopColor="#ffe3a6" />
          <stop offset="0.7" stopColor="#ffc061" />
          <stop offset="1" stopColor="#ffa83a" />
        </radialGradient>
        <linearGradient id={`${p}wax`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#d8c6a4" />
          <stop offset="0.5" stopColor="#f6ecda" />
          <stop offset="1" stopColor="#cdb791" />
        </linearGradient>
      </defs>

      {/* light around the lantern and on the ground */}
      <circle cx="130" cy="196" r="128" fill={u('halo')} />
      <ellipse cx="130" cy="352" rx="122" ry="20" fill={u('pool')} />

      {/* ring, roof with vents, top band */}
      <circle cx="130" cy="20" r="11" fill="none" stroke={u('brass')} strokeWidth="5" />
      <rect x="127" y="30" width="6" height="18" rx="2" fill={u('brassV')} />
      <rect x="98" y="46" width="64" height="12" rx="4" fill={u('brassV')} />
      <path d="M74 94 L104 58 H156 L186 94 Z" fill={u('brassV')} />
      {[113, 127, 141].map((x) => <rect key={x} x={x} y="68" width="6" height="16" rx="3" fill="#3a2610" />)}
      <rect x="66" y="92" width="128" height="12" rx="3" fill={u('brass')} />

      {/* dark glass, lit from inside */}
      <path d="M78 104 H182 L188 270 H72 Z" fill={u('glass')} />
      <circle cx="130" cy="196" r="54" fill={u('glow')} />

      {/* candle and flame */}
      <rect x="117" y="222" width="26" height="48" rx="3" fill={u('wax')} />
      <ellipse cx="130" cy="222" rx="13" ry="3.5" fill="#fff4de" />
      <path d="M130 222 V211" stroke="#2a1a0c" strokeWidth="2" strokeLinecap="round" />
      <path d="M130 160 C141 175 149 188 145 202 C142 213 118 213 115 202 C111 188 119 175 130 160 Z" fill={u('flame')} />
      <path d="M130 181 C135 189 138 196 136 203 C134 209 126 209 124 203 C122 196 125 189 130 181 Z" fill="#fffdf6" />

      {/* reflections on the glass */}
      <path d="M88 112 H96 L86 262 H80 Z" fill="#ffffff" opacity="0.06" />
      <path d="M166 112 H170 L176 262 H172 Z" fill="#ffffff" opacity="0.05" />

      {/* frame: mullions, corner posts, bottom band, base and feet */}
      <path d="M103 104 H109 L107 270 H101 Z" fill={u('brass')} />
      <path d="M151 104 H157 L159 270 H153 Z" fill={u('brass')} />
      <path d="M70 100 H80 L76 274 H64 Z" fill={u('brass')} />
      <path d="M180 100 H190 L196 274 H184 Z" fill={u('brass')} />
      <rect x="60" y="268" width="140" height="14" rx="4" fill={u('brass')} />
      <path d="M68 282 H192 L180 300 H80 Z" fill={u('brassV')} />
      <rect x="86" y="300" width="16" height="8" rx="2" fill="#7a521f" />
      <rect x="158" y="300" width="16" height="8" rx="2" fill="#7a521f" />
      <path d="M70 94.5 H190 M64 270.5 H196" stroke="#ffe9bf" strokeOpacity="0.5" strokeWidth="1" />
    </svg>
  );
}

/* Chapter art: flat, on the paper band. Ink, amber and paper; teal and rose only in Trade. */
const INK = '#1b140c';
const AMBER = '#e39b2b';
const PAPER = '#f4ead8';
const TEAL = '#2dd4bf';
const ROSE = '#fb7185';

/** Propose: a folded dark slip closed with a round amber wax seal, a "?" pressed into it. */
export function ChapterPropose() {
  const scallops = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return <circle key={i} cx={100 + Math.cos(a) * 24} cy={112 + Math.sin(a) * 24} r="5.5" fill={AMBER} />;
  });
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <g transform="rotate(-8 100 104)">
        <path d="M34 56 H146 L166 76 V152 H34 Z" fill={INK} />
        <path d="M146 56 V76 H166" fill="none" stroke={PAPER} strokeOpacity="0.45" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M34 104 H166" stroke={PAPER} strokeOpacity="0.22" strokeWidth="1.5" />
      </g>
      {scallops}
      <circle cx="100" cy="112" r="25" fill={AMBER} />
      <circle cx="100" cy="112" r="17" fill="none" stroke={INK} strokeOpacity="0.28" strokeWidth="1.5" />
      <path d="M92.5 105 C92.5 97.5 107.5 97.5 107.5 105 C107.5 111 100 111.5 100 117.5" fill="none" stroke={INK} strokeWidth="4.5" strokeLinecap="round" />
      <circle cx="100" cy="125" r="2.8" fill={INK} />
    </svg>
  );
}

/** Fund: a lantern chimney filling along a rising curve; the funded part is lit, the rest only drawn. */
export function ChapterFund() {
  const p = useSvgId();
  const chimney = 'M84 22 H116 L114 64 C134 80 144 102 142 124 C140 144 132 156 130 164 H70 C68 156 60 144 58 124 C56 102 66 80 86 64 Z';
  const curve = 'M50 166 C88 158 116 120 150 30';
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={`${p}chimney`}><path d={chimney} /></clipPath>
        <clipPath id={`${p}lit`}><rect x="0" y="104" width="200" height="96" /></clipPath>
        <clipPath id={`${p}unlit`}><rect x="0" y="0" width="200" height="104" /></clipPath>
      </defs>
      <path d={chimney} fill={PAPER} />
      <g clipPath={`url(#${p}chimney)`}>
        <g clipPath={`url(#${p}lit)`}>
          <path d={`${curve} L150 180 L50 180 Z`} fill={AMBER} />
          <path d={curve} fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
        </g>
        <g clipPath={`url(#${p}unlit)`}>
          <path d={curve} fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" strokeDasharray="5 6" />
        </g>
      </g>
      <path d={chimney} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <rect x="64" y="164" width="72" height="14" rx="3" fill={INK} />
    </svg>
  );
}

/** Trade: one vault (a bowl) with two flames of the same height rising from it, Yes teal and No rose. */
export function ChapterTrade() {
  const flame = (cx: number) =>
    `M${cx} 34 C${cx + 4} 52 ${cx + 22} 66 ${cx + 20} 90 C${cx + 18} 104 ${cx + 9} 110 ${cx} 110 C${cx - 9} 110 ${cx - 18} 104 ${cx - 20} 90 C${cx - 22} 66 ${cx - 4} 52 ${cx} 34 Z`;
  const core = (cx: number) =>
    `M${cx} 68 C${cx + 2} 78 ${cx + 11} 86 ${cx + 10} 97 C${cx + 9} 104 ${cx + 4} 106 ${cx} 106 C${cx - 4} 106 ${cx - 9} 104 ${cx - 10} 97 C${cx - 11} 86 ${cx - 2} 78 ${cx} 68 Z`;
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <path d={flame(76)} fill={TEAL} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d={core(76)} fill={PAPER} opacity="0.55" />
      <path d={flame(124)} fill={ROSE} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d={core(124)} fill={PAPER} opacity="0.55" />
      <path d="M38 116 H162 C162 148 134 168 100 168 C66 168 38 148 38 116 Z" fill={INK} />
      <ellipse cx="100" cy="116" rx="62" ry="9" fill={INK} />
      <ellipse cx="100" cy="116" rx="62" ry="9" fill="none" stroke={AMBER} strokeWidth="2" />
      <path d="M84 166 H116 L120 178 H80 Z" fill={INK} />
      <rect x="68" y="178" width="64" height="7" rx="3.5" fill={INK} />
    </svg>
  );
}
