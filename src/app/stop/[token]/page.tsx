'use client';
import { use, useState } from 'react';
import { api } from '@/lib/client';
import { Notice } from '../../ui';

/** Opened from a message. It needs one tap, because some email apps open every link by themselves. */
export default function Stop({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask'), [err, setErr] = useState('');
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 p-5">
      <h1 className="text-3xl">{state === 'done' ? 'You will not get more offers here' : 'Stop offers from this restaurant?'}</h1>
      <p lang="ur" dir="rtl" className="text-lg">{state === 'done' ? 'آپ کو مزید آفرز نہیں بھیجی جائیں گی۔' : 'کیا آپ اس ریسٹورنٹ کی آفرز بند کرنا چاہتے ہیں؟'}</p>
      <p className="text-muted">You keep your rewards and points.</p>
      {err && <Notice kind="error">{err}</Notice>}
      {state !== 'done' && <button className="btn-accent min-h-13" disabled={state === 'busy'} onClick={async () => { setState('busy'); setErr(''); try { await api('unsubscribe', { token: decodeURIComponent(token) }); setState('done'); } catch (e) { setErr((e as Error).message); setState('ask'); } }}>Stop offers · <span lang="ur">بند کریں</span></button>}
    </main>
  );
}
