import { adminTx } from '@/server/db';
export const dynamic = 'force-dynamic';
// Shortcut to Table 12 of the fictional restaurant. It does not exist outside demo databases.
export async function GET() {
  if (!(process.env.DB_NAME ?? 'tableloop_demo').endsWith('_demo')) return new Response('Not found', { status: 404 });
  const t = await adminTx(async q => (await q.query(`select t.token from tables t join businesses b on b.id = t.business_id where b.name = 'Olive Table' and t.label = '12'`)).rows[0]);
  return new Response(null, { status: 302, headers: { location: t ? `/t/${t.token}` : '/' } });
}
