import { dispatch } from '@/server/routes';
export const dynamic = 'force-dynamic';
type C = { params: Promise<{ path: string[] }> };
const h = async (req: Request, c: C) => dispatch(req, (await c.params).path);
export { h as GET, h as POST, h as PATCH };
