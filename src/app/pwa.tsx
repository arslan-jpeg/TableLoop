'use client';
import { useEffect } from 'react';

/** Browsers allow this only on https or localhost. Everywhere else the site works the same, without the offline page. */
export function Pwa() {
  useEffect(() => { if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator && window.isSecureContext) void navigator.serviceWorker.register('/sw.js').catch(() => {}); }, []);
  return null;
}
