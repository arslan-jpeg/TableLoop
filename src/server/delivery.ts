// Every outgoing message passes through here. Only the practice sender exists so far: nothing leaves this computer.
import type { Q } from './db';
import { AppError } from './errors';
import { isPractice } from './vault';

export type Message = { businessId: string; channel: 'whatsapp' | 'email'; kind: 'verification'; to: string; masked: string; body: string };
export interface Sender { send(q: Q, m: Message): Promise<void> }

const practice: Sender = {
  async send(q, m) {
    await q.query('insert into mock_messages(business_id, channel, masked, kind, body) values ($1,$2,$3,$4,$5)', [m.businessId, m.channel, m.masked, m.kind, m.body]);
  },
};
const notConnected: Sender = { async send() { throw new AppError('NOT_CONNECTED', 'Messages are not connected yet. Please ask staff for help.', 503); } };

export const sender = (): Sender => (isPractice() ? practice : notConnected);
