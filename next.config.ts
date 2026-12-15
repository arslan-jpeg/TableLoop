import type { NextConfig } from 'next';
const config: NextConfig = {
  serverExternalPackages: ['pg'], poweredByHeader: false, compress: false, // compression would delay live updates
  headers: async () => [{ source: '/:path*', headers: [
    { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Referrer-Policy', value: 'same-origin' },
  ] }, { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] }],
};
export default config;
