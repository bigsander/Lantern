import type { LucideIcon } from 'lucide-react';
import xLogo from '../assets/brands/x.svg';
import solanaLogo from '../assets/brands/solana.svg';

/**
 * The only way icons are rendered on the site: lucide-react, one stroke width
 * (1.75px at every size), three sizes.
 *   sm 16px  next to text (hints, meta, links, banners)
 *   md 20px  inside buttons and inputs, toasts
 *   lg 24px  feature and empty-state icons
 */
export const ICON_SIZE = { sm: 16, md: 20, lg: 24 } as const;
export type IconSize = keyof typeof ICON_SIZE;

export function Icon({ as: Glyph, size = 'sm', className }: { as: LucideIcon; size?: IconSize; className?: string }) {
  return <Glyph size={ICON_SIZE[size]} strokeWidth={1.75} absoluteStrokeWidth aria-hidden focusable={false} className={className} />;
}

/** Third-party brand marks, from SVGL (svgl.app). Never redrawn. */
const BRANDS = {
  x: { src: xLogo, ratio: 1200 / 1227 },
  solana: { src: solanaLogo, ratio: 1 },
} as const;

export function BrandLogo({ brand, size = 'md' }: { brand: keyof typeof BRANDS; size?: IconSize }) {
  const b = BRANDS[brand];
  const h = ICON_SIZE[size];
  return <img src={b.src} alt="" width={Math.round(h * b.ratio)} height={h} className="brand-logo" />;
}
