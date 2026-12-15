# Build status

Target: local demo for restaurant owners by New Year 2027. Budget: a domain only, so nothing here needs a paid service.

## Stage 1. Order and pay

Done:

- [x] Schema, demo data, restaurant isolation with row policies
- [x] Staff sign-in, roles, registered tablets and PINs
- [x] Table QR codes, print sheet, replacing a code
- [x] Menu, search, filters, options, cart, order tracking, English and Urdu
- [x] Kitchen board with sound, allergy notes, rejection reasons, printing
- [x] Bills: one bill, equal, by guest, by item, later orders, refunds, closing
- [x] Tax by payment type, tips, POS invoice number and total check, end-of-day cash count
- [x] Admin: menu, allergen approval, tables, staff, settings, history
- [x] Platform: add, suspend and restore restaurants, plans, record payments
- [x] Offline menu assistant in English, Urdu and Roman Urdu

Not done yet, and not shown as working in the app:

- [ ] Opening hours. There is an on/off switch for phone ordering instead.
- [ ] Editing dish options in admin or in the menu file, dish photos
- [ ] Urdu dish descriptions, and review of all Urdu text by a fluent reader
- [ ] Merging or moving tables, partial refunds

## Stage 2. Rewards and points

Done:

- [x] Mobile number or email checked with a 6-digit code, with limits on tries and requests
- [x] Contacts stored encrypted, shown masked, and marketing choices kept separate and off by default
- [x] Free starter: claimed once, usable on a later day for 14 days, needs a paid main course, capped at Rs 800
- [x] Points: 10 a visit and 5 extra for using the free starter, given after payment and serving, reversed on refund
- [x] Points catalog where each restaurant picks the dishes, the cost and a daily limit
- [x] Guest rewards page with code, points, history and choices, in English and Urdu
- [x] Cashier: add a reward by code, remove it, see the discount to enter in the POS, choose who earns points
- [x] Admin: rewards settings, guests, points corrections with a reason, private feedback
- [x] One Google review link shown to everyone, whatever rating they gave
- [x] Practice inbox and demo date, available only in demo and test databases

Not done yet:

- [ ] Real WhatsApp and email. Only the practice inbox exists, and a real server refuses to send codes until a provider is connected.
- [ ] Points for money off. They buy dishes only.
- [ ] Reward claims approved by staff for guests without a phone

## Stage 3. Ask the menu

Done:

- [x] Free offline assistant: dishes, price, spice, ruling things out, follow-up questions, sold-out dishes, dish descriptions, in English, Urdu and Roman Urdu
- [x] Allergy answers come only from approved records, cover several allergens and chosen options, and always ask the guest to confirm with staff
- [x] Says so, and offers staff, when the menu does not record something, such as halal, vegan or calories
- [x] 57 test questions, including unclear, mixed-language, allergy and trick questions, plus a sweep of every dish and allergen for false promises
- [x] Optional Anthropic AI, off by default, with read-only tools, a time limit, a hard monthly limit per restaurant and the free answer as fallback
- [x] Platform page shows AI use and cost, and sets the limit

Not done yet:

- [ ] The AI has been tested only against a stand-in. Run `npm run eval:ai` with a real key, and check prices in `src/server/assistant-ai.ts`, before switching it on for anyone.
- [ ] Urdu allergy sentences are drafts. Guests see English until a fluent person checks them and the restaurant ticks the box in Settings. The allergen names on dish pages are also unreviewed.

## Stage 4. Reminders

Done, in the practice inbox only:

- [x] Background worker, started with the demo, safe to run in several copies
- [x] Free starter reminder, birthday dessert and feedback request, each with its own on/off switch
- [x] Permission checked again at sending, STOP in English, Roman Urdu and Urdu, stop link in emails
- [x] Allowed hours, 48 hours between messages, 2 a week per guest, monthly cost limit
- [x] Editable wording with preview and approval for each language
- [x] Recovery after outages, crashes and unclear answers without sending twice, alerts and *Try again*
- [x] Signed provider reports, worker health address, platform warning when reminders stop

Not done yet:

- [ ] Real WhatsApp and email. Needs a provider account, a verified number, Meta's approval of each wording, and an adapter for its reports. Storing each restaurant's own provider keys is part of that work.
- [ ] Message prices are guesses (Rs 15 and Rs 0.5). Enter the provider's real prices first.
- [ ] Urdu messages and the new Urdu screen text are drafts. Guests get the English messages until the restaurant approves the Urdu.
- [ ] SMS is not built.

## Stage 5. Grow

Done:

- [x] Bring a friend: one invitation after the free starter is used, shared by the guest, accepted by a new guest at the table, confirmed by staff, counted only when both main courses are paid, undone by a refund
- [x] Reports: sales by day or week, returning guests, offers, friends, messages, most sold, bill download. Checked against bills counted by hand
- [x] Menu and translations from a spreadsheet, with a preview, row-by-row errors and drafts that guests do not see
- [x] Saraiki, Punjabi, Pashto, Arabic and Chinese can be switched on. **They have no texts yet.** The restaurant adds them under *Languages*
- [x] Setup guide for a new restaurant, changing your own password
- [x] Download or delete one guest's data
- [x] Platform: plan prices and limits, paid-until dates, suspension with notice, usage, cost worksheet, look-only support access that the owner can see
- [x] App icons, offline page, setup command for a real server, guides and API list

Not done yet:

- [ ] The install icon and offline page need HTTPS or localhost. On the Wi-Fi demo the site works without them.
- [ ] "Ask the menu" answers only in English and Urdu. Other languages get English answers.
- [ ] Reset of a forgotten password by email
- [ ] Automatic removal of old codes and sign-ins
- [ ] Comparing guests who got an offer with a group who did not. Reports show what happened, not what caused it.
- [ ] A restaurant with several branches. The database is prepared, the screens are not.
- [ ] The API list describes addresses and roles, not every field.

## Choices that differ from the spec

- One Next.js project instead of a monorepo. The worker shares its code and runs beside the website in the demo.
- Sign-in uses Node's built-in PBKDF2 and database sessions instead of an authentication library. Have it reviewed, or replace it, before going live on the internet.
- The demo date moves reward dates and daily sales only. Codes and sign-ins always use the real time. Moving it runs the reminders due on each day passed.
- A guest whose birthday is the day they join gets the gift from next year, so nobody can type today's date for a free dessert. The gift also needs a later visit.
- Rate limits are kept in memory, which suits one server only.

## Before any real restaurant uses it

Hosting with HTTPS and backups, new secrets instead of the local defaults (including `DATA_KEY`, which must be backed up because contacts cannot be read without it), tax rates confirmed by an accountant, allergens approved by the restaurant, Urdu review and a security review.

## Continue

All stages of the spec are built. What comes next depends on the first restaurants. Likely first: real WhatsApp (`docs/MESSAGING.md`), then a server (`docs/DEPLOYMENT.md`). Prompt for a new session:

> Read D:\TableLoop\BUILD_STATUS.md and docs\ARCHITECTURE.md, run `npm test` and `npm run e2e`, then help me with: …
