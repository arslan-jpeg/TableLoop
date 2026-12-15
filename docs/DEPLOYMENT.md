# Putting TableLoop on the internet

Not done yet. The demo runs on your laptop and needs none of this. Do this when the first restaurant says yes.

You have a domain. You also need a small Linux server that is always on. This costs money every month, so compare prices first and enter them on the Platform page under *What it costs you each month*.

## Set up

1. Install Node.js 22 or newer, PostgreSQL 18 and a web server that gives you HTTPS, such as Caddy. Point the domain at the server.
2. Copy the project there without `.data`, `.next` and `node_modules`. Run `npm ci`.
3. Copy `.env.example` to `.env` and fill it in:
   - `DB_NAME`, such as `tableloop_live`. A name ending in `_demo` or `_test` turns on practice mode, with the visible inbox and movable date.
   - `DB_PORT=5432`, and two different long passwords. `DB_ADMIN_PASSWORD` is the password of the PostgreSQL user `postgres`.
   - `BASE_URL=https://your-domain`. Sign-in cookies are only protected when this starts with https.
   - `DATA_KEY`, long random text. **Keep a copy somewhere safe, away from the server.** Without it, guest numbers and reward codes can never be read again.
   - `WEBHOOK_SECRET`, long random text.
   - `OPERATOR_EMAIL` and `OPERATOR_PASSWORD` for your own account.
4. Run `npm run setup:live`. It checks the settings, creates the tables and your account, and adds no demo data. Then remove the two `OPERATOR_` lines.
5. Run `npm run build`.
6. Keep two programs running, and let the server restart them: `npx next start -H 127.0.0.1 -p 3000` and `npm run worker`. Do not use `npm run demo` here.
7. Send the domain to port 3000. The web server must replace the `X-Forwarded-For` header with the visitor's real address, or the limits on sign-in tries can be avoided. It must not buffer `/api/live`, or screens update late.
8. Open only ports 80 and 443, and SSH for yourself. PostgreSQL must not be reachable from outside.

## Check before the first real guest

- [ ] `https://your-domain/api/health` and `/api/health/worker` both answer 200, and an outside monitor watches them
- [ ] `/demo` and *Demo tools* are not available
- [ ] A backup was made **and restored** once (see `OPERATIONS.md`)
- [ ] You signed in, added a restaurant, and its owner changed the first password under *Settings*
- [ ] A code scanned on an iPhone and on an Android phone opens the right table
- [ ] The owner's accountant confirmed the tax rates, and the kitchen approved every allergen
- [ ] A fluent person read the Urdu texts
- [ ] WhatsApp or email works (see `MESSAGING.md`). **Until then guests cannot sign up for rewards**, so switch the free starter, points and friend offer off under *Rewards*
- [ ] A security review was done. Sign-in is our own code and has not been reviewed by anyone else
- [ ] You have written terms and a privacy notice, checked by a local adviser

## Updating

Make a backup, copy the new code, then run `npm ci`, `npm run setup:live`, `npm run build`, and restart both programs. If something is wrong, go back to the old code. Restore the database only if the update changed data.

## Limits of one server

Sign-in limits are kept in memory, so run only one copy of the website. The worker may run in several copies.

## Phones and the app icon

With HTTPS, guests and staff can choose *Add to Home screen* in their browser. Without a connection they see a clear page in English and Urdu. Only code, fonts and icons are kept on the phone. Menus, orders and rewards are never stored, and an order is never sent later by surprise.
