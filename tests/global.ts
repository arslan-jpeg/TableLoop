import { setup } from '../src/server/setup';
export default async () => {
  const { startPg } = await import('../scripts/pg.mjs');
  const stop = await startPg();
  await setup('tableloop_test', { reset: true, seed: true });
  return stop;
};
