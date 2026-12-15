'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { api } from '@/lib/client';

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === ref.current) onClose(); }}
      className={`mx-auto mb-0 mt-auto max-h-[92dvh] w-full overflow-auto rounded-t-3xl bg-paper p-0 text-ink backdrop:bg-ink/50 sm:my-auto sm:rounded-3xl ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
      <div className="p-5">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-2xl">{title}</h2>
          <button className="-mr-2 -mt-1 grid size-11 shrink-0 place-items-center rounded-full text-2xl hover:bg-cream" onClick={onClose} aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export const Notice = ({ kind = 'info', children }: { kind?: 'info' | 'error' | 'ok'; children: ReactNode }) => (
  <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-xl px-4 py-3 text-sm font-medium ${kind === 'error' ? 'bg-danger-soft text-danger' : kind === 'ok' ? 'bg-olive-soft text-olive' : 'bg-citrus-soft text-ink'}`}>{children}</div>
);

export const Loading = () => <div className="grid gap-3 p-5" role="status" aria-label="Loading">{[1, 2, 3].map(i => <div key={i} className="h-24 animate-pulse rounded-2xl bg-line/50" />)}</div>;

export function StaffBar({ title, sub, role, children }: { title: string; sub?: string; role?: string; children?: ReactNode }) {
  const links = [['/staff', 'Tables', ['owner', 'manager', 'cashier', 'waiter']], ['/kitchen', 'Kitchen', ['owner', 'manager', 'cashier', 'waiter', 'kitchen']], ['/admin', 'Admin', ['owner', 'manager']]] as const;
  return (
    <header className="no-print flex flex-wrap items-center gap-x-5 gap-y-2 bg-olive px-4 py-3 text-cream">
      <div className="mr-auto"><h1 className="text-xl leading-tight">{title}</h1>{sub && <p className="text-sm opacity-80">{sub}</p>}</div>
      {children}
      <nav className="flex flex-wrap items-center gap-1">
        {links.filter(l => role && (l[2] as readonly string[]).includes(role)).map(([href, label]) => <a key={href} href={href} className="flex min-h-11 items-center rounded-full px-3 font-semibold hover:bg-white/10">{label}</a>)}
        <button className="min-h-11 rounded-full px-3 font-semibold hover:bg-white/10" onClick={async () => { await api('logout', {}); location.href = '/login'; }}>Switch user</button>
      </nav>
    </header>
  );
}

export function SignInNeeded({ code, message }: { code: string; message: string }) {
  return <main className="mx-auto grid max-w-md gap-4 p-8 text-center"><h1 className="text-3xl">{code === 'FORBIDDEN' ? 'Not allowed' : 'Please sign in'}</h1><p>{message}</p><a href="/login" className="btn-main">Go to sign-in</a></main>;
}
