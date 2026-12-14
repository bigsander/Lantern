import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { fmtCents, fmtUsdc } from '../lib/format';

export function Sparkline({ points, width = 96, height = 32, area = false }: { points: number[]; width?: number; height?: number; area?: boolean }) {
  if (points.length < 2) return null;
  const pts = points.filter((_, i) => i % 4 === 0 || i === points.length - 1);
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 0.01;
  const d = pts
    .map((p, i) => `${i ? 'L' : 'M'}${((i / (pts.length - 1)) * width).toFixed(1)},${(height - 2 - ((p - min) / span) * (height - 4)).toFixed(1)}`)
    .join(' ');
  const up = pts[pts.length - 1] >= pts[0];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={`sparkline ${up ? 'is-up' : 'is-down'}`} aria-hidden>
      {area && <path className="spark-area" d={`${d} L${width},${height} L0,${height} Z`} />}
      <path className="spark-line" d={d} fill="none" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Measures its own width so chart text stays at real pixel sizes on every screen. */
function ChartFrame({ children, height }: { children: (w: number) => ReactNode; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    setW(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="chart-frame" style={{ height }}>
      {w > 0 && children(w)}
    </div>
  );
}

const H = 220;
const PAD = { l: 44, r: 8, t: 14, b: 26 };

export function PriceChart({ points, start, end }: { points: number[]; start: string; end: string }) {
  const gid = useId();
  if (points.length < 2)
    return (
      <div className="chart-empty" style={{ height: H }}>
        <p>No trades yet. The price chart starts with the first trade in this market.</p>
      </div>
    );
  const min = Math.max(0, Math.min(...points) - 0.03);
  const max = Math.min(1, Math.max(...points) + 0.03);
  const last = points[points.length - 1];
  return (
    <ChartFrame height={H}>
      {(W) => {
        const x = (i: number) => PAD.l + (i / (points.length - 1)) * (W - PAD.l - PAD.r);
        const y = (p: number) => PAD.t + (1 - (p - min) / (max - min)) * (H - PAD.t - PAD.b);
        const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' ');
        const area = `${line} L${x(points.length - 1).toFixed(1)},${H - PAD.b} L${PAD.l},${H - PAD.b} Z`;
        return (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="price-chart" role="img" aria-label={`Yes price moved from ${fmtCents(points[0])} to ${fmtCents(last)}`}>
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--yes)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--yes)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[min, (min + max) / 2, max].map((t) => (
              <g key={t}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="grid-line" />
                <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" className="axis-label">{fmtCents(t)}</text>
              </g>
            ))}
            <path d={area} fill={`url(#${gid})`} />
            <path d={line} fill="none" stroke="var(--yes)" strokeWidth="2" strokeLinejoin="round" />
            <circle cx={x(points.length - 1)} cy={y(last)} r="4" fill="var(--yes)" stroke="var(--surface)" strokeWidth="2" />
            <text x={PAD.l} y={H - 6} className="axis-label">{start}</text>
            <text x={W - PAD.r} y={H - 6} textAnchor="end" className="axis-label">{end}</text>
          </svg>
        );
      }}
    </ChartFrame>
  );
}

/** Funding curve: LP share price against USDC raised, p(R) = √(1 + 4·D·R / S_T²). */
export function curvePriceAt(target: number, supplyAtTarget: number, raised: number) {
  const d = target - supplyAtTarget;
  return Math.sqrt(1 + (4 * d * raised) / (supplyAtTarget * supplyAtTarget));
}

export function CurveChart({ target, supplyAtTarget, raised, mine = [], height = H }: {
  target: number; supplyAtTarget: number; raised: number;
  /** Ranges of the curve this wallet bought (USDC raised before and after each deposit). */
  mine?: { from: number; to: number }[];
  height?: number;
}) {
  const gid = useId();
  const price = (r: number) => curvePriceAt(target, supplyAtTarget, r);
  const pMin = 1;
  const pMax = price(target);
  const now = price(raised);
  return (
    <ChartFrame height={height}>
      {(W) => {
        const x = (r: number) => PAD.l + (r / target) * (W - PAD.l - PAD.r);
        const y = (p: number) => PAD.t + (1 - (p - pMin * 0.9) / (pMax * 1.04 - pMin * 0.9)) * (height - PAD.t - PAD.b);
        const N = 48;
        const pts = Array.from({ length: N + 1 }, (_, i) => (i / N) * target);
        const toPath = (rs: number[]) => rs.map((r, i) => `${i ? 'L' : 'M'}${x(r).toFixed(1)},${y(price(r)).toFixed(1)}`).join(' ');
        const line = toPath(pts);
        const solid = toPath(pts.filter((r) => r <= raised).concat(raised));
        const filled = `${solid} L${x(raised).toFixed(1)},${height - PAD.b} L${PAD.l},${height - PAD.b} Z`;
        const labelX = x(raised) + 10;
        const labelRight = labelX + 150 > W;
        return (
          <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} className="price-chart" role="img"
            aria-label={`Funding curve: ${fmtUsdc(raised)} of ${fmtUsdc(target)} USDC raised. A vault share costs ${now.toFixed(3)} USDC now, rising to ${pMax.toFixed(2)} at the target.`}>
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--fund)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--fund)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {[pMin, (pMin + pMax) / 2, pMax].map((t) => (
              <g key={t}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="grid-line" />
                <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" className="axis-label">{t.toFixed(2)}</text>
              </g>
            ))}
            <path d={filled} fill={`url(#${gid})`} />
            {mine.map((seg, i) => (
              <rect key={i} x={x(seg.from)} width={Math.max(2, x(seg.to) - x(seg.from))} y={PAD.t} height={height - PAD.t - PAD.b} className="curve-mine" />
            ))}
            <path d={line} fill="none" stroke="var(--line-strong)" strokeWidth="2" strokeDasharray="5 5" />
            <path d={solid} fill="none" stroke="var(--fund)" strokeWidth="2.5" />
            <line x1={x(raised)} x2={x(raised)} y1={y(now)} y2={height - PAD.b} stroke="var(--fund)" strokeDasharray="3 3" />
            <circle cx={x(raised)} cy={y(now)} r="5" fill="var(--fund)" stroke="var(--surface)" strokeWidth="2" />
            <text x={labelRight ? x(raised) - 10 : labelX} y={y(now) - 12} textAnchor={labelRight ? 'end' : 'start'} className="axis-label axis-strong">
              Now {now.toFixed(3)} USDC / share
            </text>
            <text x={PAD.l} y={height - 6} className="axis-label">0</text>
            <text x={W - PAD.r} y={height - 6} textAnchor="end" className="axis-label">{fmtUsdc(target)} USDC target</text>
          </svg>
        );
      }}
    </ChartFrame>
  );
}
