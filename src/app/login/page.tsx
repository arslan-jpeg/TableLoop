'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client';
import { Loading, Notice } from '../ui';

type Me = { user: { name: string; role: string } | null; device: { label: string; staff: { id: string; name: string; role: string }[] } | null };
const home = (role: string) => ({ platform: '/platform', owner: '/admin', manager: '/staff', cashier: '/staff', waiter: '/staff', kitchen: '/kitchen' })[role] ?? '/';

export default function Login() {
  const [me, setMe] = useState<Me | null>(null);
  const [useEmail, setUseEmail] = useState(false);
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [pin, setPin] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { api<Me>('me').then(setMe, e => setErr(e.message)); }, []);
  const go = async (path: string, body: object) => {
    setBusy(true); setErr('');
    try { location.href = home((await api(path, body)).role); } catch (e) { setErr((e as Error).message); setPin(''); setBusy(false); }
  };
  if (!me) return err ? <main className="mx-auto max-w-sm p-8"><Notice kind="error">{err}</Notice></main> : <Loading />;
  const pinMode = !!me.device?.staff.length && !useEmail;
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center gap-5 p-6">
      <a href="/" className="font-display text-3xl text-olive">TableLoop</a>
      {me.user && <Notice>Signed in as {me.user.name}. <a className="underline" href={home(me.user.role)}>Continue</a></Notice>}
      {pinMode ? (
        !who ? <>
          <h1 className="text-2xl">Who is using this tablet?</h1>
          <div className="grid gap-2">{me.device!.staff.map(s => <button key={s.id} className="btn-line !justify-between" onClick={() => setWho(s)}><span>{s.name}</span><span className="text-sm font-normal capitalize text-muted">{s.role}</span></button>)}</div>
        </> : (
          <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void go('staff/pin-login', { userId: who.id, pin }); }}>
            <label><span className="label">PIN for {who.name}</span><input autoFocus className="field num text-center text-3xl tracking-[.5em]" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></label>
            {err && <Notice kind="error">{err}</Notice>}
            <button className="btn-main" disabled={busy || pin.length < 4}>Sign in</button>
            <button type="button" className="btn-line" onClick={() => { setWho(null); setPin(''); setErr(''); }}>Someone else</button>
          </form>
        )
      ) : (
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void go('login', { email, password }); }}>
          <h1 className="text-2xl">Restaurant sign-in</h1>
          <label><span className="label">Email</span><input className="field" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
          <label><span className="label">Password</span><input className="field" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
          {err && <Notice kind="error">{err}</Notice>}
          <button className="btn-main" disabled={busy}>Sign in</button>
        </form>
      )}
      {!!me.device?.staff.length && <button className="min-h-11 text-olive underline" onClick={() => { setUseEmail(!useEmail); setErr(''); }}>{useEmail ? 'Use a PIN instead' : 'Use email and password'}</button>}
    </main>
  );
}
