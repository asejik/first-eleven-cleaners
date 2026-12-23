'use client';

import { useEffect, useState } from 'react';
import styles from './field.module.css';

/** The quiet border a scanner needs around the code, in squares. */
const QUIET = 4;

/** Loaded on its own, so only the field app carries it. Called early, it also works offline later. */
export const loadQrLibrary = () => import('qrcode-generator').then((m) => m.default);

/**
 * A QR code drawn on the phone itself: the link inside may open someone's details, so it's never
 * sent to an outside QR service.
 */
export function QrCode({ value, label }: { value: string; label: string }) {
  const [drawn, setDrawn] = useState<{ value: string; size: number; path: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    loadQrLibrary()
      .then((qrcode) => {
        const qr = qrcode(0, 'M');
        qr.addData(value);
        qr.make();
        const n = qr.getModuleCount();
        let path = '';
        for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
        if (current) setDrawn({ value, size: n + QUIET * 2, path });
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [value]);

  if (drawn?.value === value) {
    return (
      <svg className={styles.qr} viewBox={`0 0 ${drawn.size} ${drawn.size}`} role="img" aria-label={label} shapeRendering="crispEdges">
        <rect width={drawn.size} height={drawn.size} fill="#ffffff" />
        <path d={drawn.path} fill="#000000" />
      </svg>
    );
  }
  return <p className={styles.muted}>{failed ? 'The QR code couldn’t be drawn. Check your signal and open this screen again.' : 'Drawing the QR code…'}</p>;
}
