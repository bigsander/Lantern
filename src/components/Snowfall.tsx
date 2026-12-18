import type { CSSProperties } from 'react';
import { SNOW_ALLOWED } from '../lib/season';

/**
 * Light snow for the winter edition: a few soft dots drifting down, pure CSS (transform only), behind
 * the content of the area it sits in, never clickable and hidden from screen readers. Renders nothing
 * outside the season, with reduced motion, data saver or on low-power devices (lib/season.ts).
 */

// Fixed positions (no randomness per render): left %, size px, duration s, start offset s, sideways drift px, opacity.
const FLAKES: [number, number, number, number, number, number][] = [
  [4, 4, 13, 2, 18, 0.6], [12, 3, 16, 9, -14, 0.45], [21, 5, 12, 5, 22, 0.55], [29, 3, 15, 12, -10, 0.4],
  [37, 4, 14, 3, 16, 0.6], [46, 3, 17, 8, -18, 0.45], [54, 4, 13, 11, 12, 0.55], [62, 3, 16, 1, -16, 0.4],
  [70, 5, 12, 7, 20, 0.6], [78, 3, 15, 10, -12, 0.45], [86, 4, 14, 4, 14, 0.55], [93, 3, 17, 13, -20, 0.4],
  [16, 4, 18, 15, 10, 0.5], [66, 4, 18, 6, -10, 0.5],
];

export function Snowfall({ variant }: { variant: 'hero' | 'band' }) {
  if (!SNOW_ALLOWED) return null;
  const small = window.matchMedia('(max-width: 719px)').matches;
  // Every other flake on phones: about 6 instead of 14.
  const flakes = small ? FLAKES.filter((_, i) => i % 2 === 0).slice(0, 6) : FLAKES;
  return (
    <div className={`snowfall snowfall-${variant}`} aria-hidden="true">
      {flakes.map(([x, s, d, delay, drift, o], i) => (
        <span key={i} style={{ '--x': `${x}%`, '--s': `${s}px`, '--d': `${d}s`, '--delay': `${-delay}s`, '--drift': `${drift}px`, '--o': o } as CSSProperties} />
      ))}
    </div>
  );
}
