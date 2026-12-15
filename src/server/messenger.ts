// Sends reminders. Only the practice messenger exists: nothing leaves this computer.
// A real provider must implement the same two functions and use deliveryId as its idempotency key.
import { tenantTx } from './db';
import { digest, isPractice } from './vault';
import { timingSafeEqual } from 'node:crypto';

export type Channel = 'whatsapp' | 'email';
export type Outgoing = { deliveryId: string; businessId: string; channel: Channel; kind: string; to: string; masked: string; body: string };
/** retry: try later. permanent: never. declined: the provider chose not to deliver. unknown: it may have been sent. */
export class SendError extends Error { constructor(public type: 'retry' | 'permanent' | 'declined' | 'unknown', message: string, public retryAfterSec?: number) { super(message); } }
export interface Messenger {
  send(m: Outgoing): Promise<string>;
  /** The provider's ID if it has the message, 'missing' if it certainly does not, or null if it cannot say. */
  find(businessId: string, deliveryId: string): Promise<string | 'missing' | null>;
}

const practice: Messenger = {
  send: m => tenantTx(m.businessId, async q => {
    await q.query('insert into mock_messages(business_id, channel, masked, kind, body, delivery_id) values ($1,$2,$3,$4,$5,$6) on conflict (delivery_id) do nothing', [m.businessId, m.channel, m.masked, m.kind, m.body, m.deliveryId]);
    return `practice:${m.deliveryId}`;
  }),
  find: (businessId, id) => tenantTx(businessId, async q => (await q.query('select 1 from mock_messages where delivery_id = $1', [id])).rowCount ? `practice:${id}` : 'missing'),
};
export const messenger = (): Messenger | null => (isPractice() ? practice : null);

/* ---------- Email unsubscribe links ---------- */
const sign = (businessId: string, guestId: string, channel: string) => digest('unsubscribe', `${businessId}:${guestId}:${channel}`).slice(0, 32);
export const stopToken = (businessId: string, guestId: string, channel: Channel) => [businessId, guestId, channel, sign(businessId, guestId, channel)].join('~');
export function readStopToken(token: string) {
  const [businessId = '', guestId = '', channel = '', sig = ''] = token.split('~'), want = Buffer.from(sign(businessId, guestId, channel)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return { businessId, guestId, channel: channel as Channel };
}
