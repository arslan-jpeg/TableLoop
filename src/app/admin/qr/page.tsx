'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError } from '@/lib/client';
import { Loading, Notice, SignInNeeded } from '../../ui';

export default function QrSheet() {
  const [d, setD] = useState<{ business: string; base: string; codes: { label: string; svg: string }[] } | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  useEffect(() => {
    api('admin').then(async a => {
      const base = a.baseUrl || location.origin;
      const codes = await Promise.all(a.tables.filter((t: { active: boolean }) => t.active).map(async (t: { label: string; token: string }) => ({ label: t.label, svg: await QRCode.toString(`${base}/t/${t.token}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#24251f', light: '#ffffff' } }) })));
      setD({ business: a.menu.business.name, base, codes });
    }).catch(setErr);
  }, []);
  if (err) return <SignInNeeded code={err.code} message={err.message} />;
  if (!d) return <Loading />;
  return (
    <main className="mx-auto max-w-5xl p-5">
      <div className="no-print mb-6 grid gap-4"><div className="flex flex-wrap items-center gap-3"><h1 className="mr-auto text-3xl">Table QR codes</h1><a className="btn-line" href="/admin">Back</a><button className="btn-accent" onClick={() => { void api('admin/setup', { step: 'qr', done: true }).catch(() => {}); print(); }}>Print</button></div>
        <Notice>These codes open <b className="num">{d.base}</b>. For a local demo, phones must be on the same Wi-Fi as this computer. If the Wi-Fi changes, restart TableLoop and print again.</Notice></div>
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">{d.codes.map(c => <li key={c.label} className="break-inside-avoid rounded-2xl border-2 border-olive bg-white p-4 text-center"><p className="font-display text-lg">{d.business}</p><div className="mx-auto my-2 max-w-52" role="img" aria-label={`QR code for table ${c.label}`} dangerouslySetInnerHTML={{ __html: c.svg }} /><p className="font-display text-3xl">Table {c.label}</p><p className="text-sm">Scan to order</p><p lang="ur" dir="rtl" className="text-sm">آرڈر کے لیے اسکین کریں</p></li>)}</ul>
    </main>
  );
}
