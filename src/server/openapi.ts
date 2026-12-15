// The list of every address the app answers, with who may use it. A test fails when a route is missing here.
import { routes } from './routes';

const ABOUT: Record<string, string> = {
  'GET table-links/:token': 'What a QR code opens: table, restaurant and languages', 'POST table-sessions': 'Join a table. Body: token. Sets the guest cookie',
  'GET guest': 'This table: orders and bill', 'GET menu': 'The menu. Query: lang', 'POST orders': 'Place an order. Body: key (one per attempt), lines, note, allergyNote, expectedSubtotal. Repeating the same key never orders twice',
  'POST chat': 'Ask the menu. Body: question, previous. Query: lang', 'POST assistance': 'Call staff, ask for the bill or a split',
  'GET me': 'Who is signed in, and which tablet this is', 'POST login': 'Sign in with email and password', 'POST staff/pin-login': 'Sign in with a PIN on a registered tablet', 'POST logout': 'Sign out', 'POST me/password': 'Change your own password. Signs out other devices',
  'GET staff/orders': 'Orders for the kitchen', 'PATCH staff/orders/:id/status': 'Move an order forward, or reject or cancel it', 'POST staff/orders/:id/pos-entered': 'Mark an order as typed into the POS', 'GET staff/floor': 'All tables and open requests',
  'POST staff/seatings': 'Open a table', 'POST staff/seatings/:id/close': 'Close a table. A reason is needed when money is unpaid', 'GET staff/seatings/:id/bill': 'Bill, rewards and orders of one table', 'POST staff/seatings/:id/split': 'Make bills: single, equal, guest or items',
  'POST staff/checks/:id/settle': 'Record a payment. Refused when expectedTotal is not the current total', 'POST staff/checks/:id/refund': 'Refund a paid bill. Points and friend offers are taken back', 'POST staff/assistance/:id/done': 'Mark a request as handled',
  'GET staff/day': 'Sales of one day by payment type', 'POST staff/cash-closings': 'Save a cash count', 'PATCH staff/availability': 'Mark a dish sold out or available',
  'GET admin': 'Everything the admin page shows', 'POST admin/dishes': 'Add a dish', 'PATCH admin/dishes/:id': 'Change a dish', 'POST admin/dishes/:id/approve': 'Confirm allergens were checked', 'POST admin/dishes/:id/archive': 'Remove a dish from the menu',
  'POST admin/categories': 'Add a category', 'PATCH admin/categories/:id': 'Say if a category holds starters, mains or other', 'PATCH admin/settings': 'Save tax, fee, languages and POS mode', 'POST admin/tables': 'Add a table, up to the plan limit', 'POST admin/tables/:id/rotate': 'Replace a QR code',
  'POST admin/staff': 'Add a person', 'PATCH admin/staff/:id': 'Turn a person on or off', 'POST admin/devices': 'Register this tablet', 'POST admin/devices/:id/remove': 'Remove a tablet',
  'GET offer': 'The offers a guest can join', 'POST verify/start': 'Send a 6-digit code', 'POST verify/confirm': 'Check the code and open the wallet. Sets the wallet cookie', 'POST claims': 'Claim the free starter. Repeating it returns the first one',
  'GET wallet': 'Rewards, points and invitation of this guest', 'POST wallet/sign-out': 'Sign this phone out of the wallet', 'PATCH preferences': 'Allow or stop offers', 'POST benefits': 'Put a reward on this bill', 'POST benefits/:id/release': 'Take a reward off this bill',
  'GET feedback': 'Whether feedback was sent', 'POST feedback': 'Send private feedback', 'POST review-clicks': 'Get the Google review link',
  'POST staff/rewards/reserve': 'Add a reward by its code', 'POST staff/benefits/:id/release': 'Take a reward off a bill', 'GET admin/loyalty': 'Reward settings, guests and feedback', 'PATCH admin/loyalty': 'Save reward settings', 'POST admin/catalog': 'Say what points buy',
  'POST admin/guests/:id/points': 'Add or remove points with a reason', 'POST admin/feedback/:id/handled': 'Mark feedback as handled', 'POST admin/demo-clock': 'Practice only: move the date',
  'GET admin/messages': 'Planned and sent reminders, wording and alerts', 'PATCH admin/messages': 'Save reminder settings', 'POST admin/messages/wording': 'Change the wording of a reminder', 'POST admin/messages/jobs/:id': 'Try a reminder again, or say that it did arrive',
  'POST admin/incidents/:id/resolve': 'Close an alert and replay its events', 'POST admin/practice-stop': 'Practice only: reply STOP as the guest', 'POST unsubscribe': 'Stop offers with the signed link in a message', 'POST webhooks/messages': 'Delivery news from the message provider. Signed with WEBHOOK_SECRET',
  'GET invitations/:code': 'What an invitation offers', 'POST invitations/accept': 'Accept an invitation at the table. Body: code', 'POST staff/referrals/:id/confirm': 'Confirm both people are at the table. Body: seatingId',
  'GET admin/reports': 'Report for a period. Query: from, to', 'POST admin/reports/bills': 'One CSV row for each paid bill. Body: from, to', 'GET admin/translations': 'All texts in one language. Query: lang', 'POST admin/translations': 'Check or save translations. Body: lang, csv or rows, approved, apply',
  'GET admin/menu-file': 'The menu as CSV', 'POST admin/menu-file': 'Check or save a menu CSV. Body: csv, apply', 'POST admin/setup': 'Tick a step of the setup guide', 'POST admin/sample-history': 'Practice only: add a month of made-up bills',
  'POST admin/guests/:id/data': 'All data held about one guest', 'POST admin/guests/:id/delete': 'Delete a guest and keep paid bills without the name',
  'GET platform': 'All restaurants, plans and costs', 'POST platform/businesses': 'Add a restaurant with a 14-day trial', 'PATCH platform/businesses/:id': 'Change status, plan or AI limit', 'POST platform/businesses/:id/payments': 'Record a subscription payment', 'GET platform/businesses/:id/usage': 'Counts and costs for six months',
  'POST platform/businesses/:id/support': 'Look at a restaurant for a short time, with a reason', 'POST platform/support/end': 'Stop looking', 'PATCH platform/plans/:plan': 'Change a plan', 'PATCH platform/costs': 'Save the cost worksheet',
};
export const undocumented = () => { const real = routes.map(r => `${r.method} ${r.pattern}`); return [...real.filter(k => !ABOUT[k]), ...Object.keys(ABOUT).filter(k => !real.includes(k))]; };

export function openapi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const who = r.run.who ?? 'open', params = [...r.pattern.matchAll(/:(\w+)/g)].map(m => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const about = ABOUT[`${r.method} ${r.pattern}`], group = who === 'guest' ? 'Guest' : who === 'platform' ? 'Platform operator' : who === 'open' ? 'Open or checked inside' : r.pattern.startsWith('admin') ? 'Restaurant admin' : 'Staff';
    (paths[`/api/${r.pattern.replace(/:(\w+)/g, '{$1}')}`] ??= {})[r.method.toLowerCase()] = {
      summary: about, tags: [group], ...(params.length && { parameters: params }), ...(who !== 'open' && { security: [{ [who === 'guest' ? 'guest' : 'staff']: [] }], 'x-roles': who }),
      ...(r.method !== 'GET' && { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } } }),
      responses: { 200: { description: 'Done', content: { 'application/json': { schema: { type: 'object' } } } }, default: { $ref: '#/components/responses/Problem' } },
    };
  }
  return {
    openapi: '3.1.0', info: { title: 'TableLoop', version: '1.0.0', description: 'Used by the TableLoop screens. Money is in paisa (100 = Rs 1). Restaurants are kept apart by the database, so an id from another restaurant answers “not found”.' },
    paths, components: {
      securitySchemes: { guest: { type: 'apiKey', in: 'cookie', name: 'tl_guest' }, staff: { type: 'apiKey', in: 'cookie', name: 'tl_staff' } },
      responses: { Problem: { description: 'A problem, in words that can be shown to the person', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', required: ['code', 'message', 'requestId'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } } } } } } },
    },
  };
}
