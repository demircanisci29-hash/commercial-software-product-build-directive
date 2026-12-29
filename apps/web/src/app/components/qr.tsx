import { useMemo } from 'react';
import { encodeQr } from './qr-encode.ts';
import { say } from '@obelus/i18n';

/** Drawn in the browser, so the secret inside never goes to another service. */
export function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const cells = encodeQr(text);
    let d = '';
    cells.forEach((row, y) => row.forEach((dark, x) => (d += dark ? `M${x} ${y}h1v1h-1z` : '')));
    return { size: cells.length, path: d };
  }, [text]);
  return (
    <svg viewBox={`-3 -3 ${size + 6} ${size + 6}`} width="208" height="208" role="img" aria-label={say`QR code for your authenticator app`} shapeRendering="crispEdges" style={{ borderRadius: 8 }}>
      <rect x="-3" y="-3" width={size + 6} height={size + 6} fill="#fff" />
      <path d={path} fill="#101715" />
    </svg>
  );
}
