'use client';
import { use, useEffect, useState } from 'react';
import { LANGUAGES, translate } from '@/lib/i18n';
import { WalletView } from '../../rewards';

/** The guest's saved page between visits. It opens only on a phone that has verified its number. */
export default function Wallet({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [lang, setLang] = useState('en');
  useEffect(() => { const l = localStorage.getItem('tl_lang') ?? 'en'; setLang(l in LANGUAGES ? l : 'en'); }, []);
  return (
    <main lang={lang} dir={LANGUAGES[lang].dir} className="mx-auto min-h-dvh max-w-lg pb-12">
      <WalletView lang={lang} atTable={false} restaurant={id} />
      <p className="px-4 pt-6 text-sm text-muted">{translate(lang, 'walletHelp')}</p>
    </main>
  );
}
