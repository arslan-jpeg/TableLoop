import type { Metadata, Viewport } from 'next';
import { Figtree, Noto_Nastaliq_Urdu, Young_Serif } from 'next/font/google';
import { Pwa } from './pwa';
import './globals.css';

const figtree = Figtree({ subsets: ['latin'], variable: '--font-figtree' });
const young = Young_Serif({ subsets: ['latin'], weight: '400', variable: '--font-young' });
const urdu = Noto_Nastaliq_Urdu({ subsets: ['arabic'], variable: '--font-urdu', preload: false });

export const metadata: Metadata = { title: 'TableLoop', description: 'QR ordering that works beside the till you already have.' };
export const viewport: Viewport = { themeColor: '#39431f', width: 'device-width', initialScale: 1 };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${figtree.variable} ${young.variable} ${urdu.variable}`}><body>{children}<Pwa /></body></html>;
}
