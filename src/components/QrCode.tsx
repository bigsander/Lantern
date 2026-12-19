import { useMemo } from 'react';
import { encode } from 'uqr';

/**
 * A QR code as inline SVG (uqr encodes it; one path draws it). Dark modules on white with a quiet
 * zone, the way phone cameras and wallet scanners read most reliably, whatever the page theme.
 */
export function QrCode({ value, label, size = 184 }: { value: string; label: string; size?: number }) {
  const { d, n } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 3 });
    let path = '';
    qr.data.forEach((row, y) => row.forEach((on, x) => {
      if (on) path += `M${x} ${y}h1v1h-1z`;
    }));
    return { d: path, n: qr.size };
  }, [value]);
  return (
    <svg className="qr-code" viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#ffffff" />
      <path d={d} fill="#0b0c10" />
    </svg>
  );
}
