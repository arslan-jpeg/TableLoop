# TableLoop | Claude Code implementation prompt (version 2)

Version 2 turns the original brief into a multi-restaurant SaaS for Pakistan, launching in Multan and then Lahore. The main changes:

- Platform administration for many restaurants, with plans and suspension
- WhatsApp and email messaging, with local SMS as an optional adapter
- A built-in worker instead of n8n
- Bills that can be split, with tax that depends on payment type
- A points catalog the restaurant edits itself
- English and Urdu, with more languages addable from settings
- Use alongside a restaurant's existing POS
- Five build stages with a review after each

Act as my lead full-stack engineer, restaurant operations analyst, UX designer and QA engineer. Build a working multi-tenant restaurant retention SaaS with a customer website, installable mobile web app, kitchen display, cashier interface, restaurant owner dashboard and platform administration. Use TableLoop as a replaceable working name. Work directly in the current project. Produce working software, migrations, tests and instructions. A plan or landing page alone is incomplete.

## 1. How to work

Inspect the repository and its instructions first. Preserve existing work and compatible technology. In an empty project, choose compatible stable versions, document them and commit a lockfile. Write a short plan and acceptance checklist in BUILD_STATUS.md, then immediately implement the first vertical slice. Build one stage from section 9 at a time. At the end of each stage run tests, fix failures, update the checklist, record the next command and stop for owner review. Start the next stage only when asked. If context runs short, save progress so another session can resume. Avoid unnecessary questions. Use the demo defaults below and record assumptions. If a dependency is unavailable, implement its interface, mock and contract tests, continue elsewhere and report the exact limitation.

Development machine notes: Windows 10, Node 24, Git and 16 GB RAM. C: is short of space, so keep the repository, package store, database data and any Docker disk image on D:. Docker was not installed when this was written. Support Docker Compose and also a documented project-local PostgreSQL without Docker. Never substitute SQLite, because the locking tests need real PostgreSQL.

Keep development local. No production deployment, real customer imports, paid API calls, outgoing messages or live charges without explicit authorization. Use fictional data. Do not claim tests, third-party imports, publishing or provider delivery succeeded without execution evidence. Never put secrets in the repository, browser bundle, prompt, workflow JSON or logs.

## 2. What a successful demo looks like

A restaurant owner can show this in five minutes on two devices. A guest scans Table 12, claims an optional free appetizer, finds suitable chicken dishes, orders and sees the kitchen acknowledge the ticket. Staff serve and settle the bill. The guest sees a neutral review invitation. The owner advances a demo clock to see a reminder, a second visit, single-use redemption, points, a shared offer and a new paying guest. The owner can trace each result to a real order or event. Anonymous guests can browse and order just as easily.

The product is sold to many restaurants. Seed one pilot restaurant and a second isolated restaurant for security tests. Support multiple locations per brand. Default rewards to the issuing location. Configure store name, logo, hours, IANA timezone, languages, currency, tax profile, service fee, contact details, review URL, campaign terms and sender identity per restaurant. Use Asia/Karachi, PKR and English with Urdu available. Keep an America/New_York USD fixture only to test timezones and currency. Require explicit market configuration for production. Make no assumptions about tax rules, local messaging availability or regulatory compliance.

### Product decisions

| Topic | Decision |
|---|---|
| Market | Pakistan. Multan first, then Lahore. Both fall under the Punjab Revenue Authority (PRA). |
| Customers | Many restaurants on one platform, each isolated. Many already use a POS. |
| Messaging | WhatsApp first, email second. Local SMS is an adapter that stays off until a provider is chosen. |
| Automation | A built-in PostgreSQL-backed worker. n8n is optional and never required. |
| Languages | English by default. Urdu and other languages are enabled per restaurant. |
| Bills | Guests at one table can split the bill. |
| Points | The restaurant sets what points buy and how many each item costs. |

### POS modes

Set one mode per location.

- **Companion mode (default).** The existing POS remains the till and issues the official tax invoice. TableLoop handles guest ordering, rewards and loyalty. Staff enter each accepted order in the POS, and at settlement the cashier sees the exact discount to apply there and records the POS invoice number and amount paid. Flag any mismatch between the TableLoop and POS totals. Show staff a clear "Enter in POS" state so that no order is missed or entered twice.
- **Standalone mode.** For a restaurant without a POS. Keep it disabled for live tax invoicing until a PRA adapter is built and tested against official documentation. Label its receipts as order summaries, never as tax invoices.

Define a POS adapter and a PRA e-invoicing adapter with fake implementations. Add direct integrations one POS brand at a time after a real customer needs it.

## 3. Architecture and boundaries

- Use a TypeScript monorepo with Next.js App Router, React, accessible components, Tailwind, Zod, PostgreSQL, SQL migrations and a background worker. Use a maintained authentication library for staff. Provide local services through Docker Compose or the documented project-local PostgreSQL, plus a mock WhatsApp, email and SMS inbox. Include one documented startup command and a reset script restricted to disposable demo databases. Deploy web and worker as always-on processes, because live ticket updates and scheduled jobs do not suit serverless-only hosting.
- Make the public base URL configurable and use it in every QR code and link. For the two-device demo, document two HTTPS options: a trusted local certificate on the shared Wi-Fi, or a temporary tunnel. A tunnel exposes the demo to the internet, so start one only with explicit approval and fictional data.
- Build the customer experience as a responsive installable PWA with manifest, icons, HTTPS guidance and a service worker. A scan opens an ordinary web URL without installation. Cache public assets only. Label any cached menu as stale. Never cache private data or queue orders offline. A native app store release is outside this MVP. Keep the API reusable by a later Expo app.
- The application owns identity, consent, eligibility, prices, orders, checks, reward and points transactions, scheduling records and provider delivery state. A messaging or worker outage must leave dining, order handling and redemption usable.
- The built-in worker is the only required scheduler. Persist tasks in PostgreSQL with unique business keys so accidental overlap is safe. n8n is excluded from the core because hosting client workflows on a shared instance needs a paid license, and it adds another service to run. Keep the signed internal endpoints narrow enough that an external tool could call them later. Use SSE with reconnect and polling fallback for tickets. Start with pay at counter and manual staff settlement. Do not assume any particular POS, card processor or printer.
- Use the Anthropic SDK behind a server-only menu assistant adapter and a deterministic offline adapter. Set the model and a monthly spending cap per restaurant in configuration. Put WhatsApp Business Platform (Cloud API), email and local SMS behind separate server-only delivery adapters with mock defaults. Confirm current API versions, target market support and provider requirements before enabling. No vector database is necessary for the demo menu.
- Store interface text in translation files and restaurant content in translation tables. See section 5F.

## 4. Screens and interaction design

Design a warm restaurant experience with cream, dark olive, charcoal and a restrained citrus accent. Provide polished typography, generous spacing, realistic local fixture illustrations or licensed assets, clear prices and no fake testimonials. Use accessible contrast, keyboard focus, readable status labels, 44px tap targets, screen reader announcements and reduced motion. Test 360px, 390px, tablet and desktop. Use skeleton, empty, retry, offline, expired and permission-denied states.

1. Public website at / with a working demo route, product walkthrough and restaurant sign-in. Each venue gets a branded public menu and store information page. No invented revenue claims.
2. /t/[opaqueToken] opens a branded table page showing venue and table number. Offer “A free appetizer on your next visit” with equally visible “Claim offer” and “View menu” actions. No forced account, app install, birthday or marketing. Remember dismissal for the session. Provide “Wrong table?” and staff assistance. If staff have not opened the table yet, show the menu and hold the first order as a seating request that staff approve with one tap.
3. Menu shows category tabs, search, dietary filters, available items, prices, a prominent “Ask the menu” input, suggested questions, item details and sticky cart. Chat and browsing share cart and menu state. Show modifier costs before adding. Preserve cart through navigation and recoverable errors.
4. Checkout shows table, quantities, modifiers, notes, discount, service fee and “Place order · Pay at counter”. Where tax differs by payment type, show both totals clearly, such as “Pay by cash: PKR X” and “Pay by card or wallet: PKR Y”. Guests can view the running bill and request a split. Order tracker distinguishes waiting for staff from accepted, preparing, ready and served. A denied order gets a reason and recovery action.
5. /wallet uses verified access. Show codes as QR and text, terms, exact local expiry, eligible items, points history, preferences and referral share button. Provide a recovery path without putting personal data in URLs. Show the points balance, what it can buy now and how many points remain until the next item.
6. /kitchen provides a high-contrast board with table, elapsed time, modifiers, prominent allergy notes, guarded status actions and a repeating sound until a new ticket is acknowledged. Show a visible warning when the live connection drops. /staff manages table sessions, verifies offers, splits and settles bills and handles disputes. Provide a printable open-orders list and a documented paper procedure for power or internet cuts, with later entry that cannot duplicate orders. Kitchen sees no marketing profiles.
7. /admin includes guided onboarding, menu editor with CSV preview and row errors, allergen approval, availability toggle, table QR print sheets, staff roles and PINs, customer history, campaign editor with test preview, points settings, languages and translations, tax and payment types, POS mode, messaging connection status, event timeline, feedback inbox, analytics and failed-job recovery. No decorative controls. Disable unfinished integrations with a reason.
8. /platform is for the SaaS operator only. Create and suspend restaurants, start trials, assign plans and feature limits, record subscription payments received by bank transfer or wallet, and view usage, message and AI cost per restaurant. Subscription billing starts manual, with no online charges. A suspended restaurant loses new campaigns and guest ordering after a configurable grace period, but keeps access to its data export and guests keep their history. Support access to a restaurant requires a reason, expires automatically and is visible in that restaurant's audit log.

Staff roles are owner, manager, cashier, waiter and kitchen. Owners and managers sign in with email and password, with two-step verification available. On a registered shared tablet, staff switch with a short rate-limited PIN. A PIN alone never works on an unregistered device and cannot approve refunds or corrections above the configured limit.

## 5. Implement the guest journey with these business rules

### A. Table and identity

Generate high-entropy revocable table tokens with a printable PDF per venue. QR identifies a table only. Bind each guest to a separate short-lived session within a staff-managed seating. For the pilot, allow requests from a scan but require staff acceptance before preparation. Reject stale seating IDs and block access to previous diners’ orders. Rate-limit abuse. Rotating a QR invalidates the old link. Do not invalidate a legitimate guest’s private receipt when staff closes seating.

Ask for first name, WhatsApp number, email and birthday month/day. Require only first name and one verified contact to create a wallet. By default the welcome reward requires a verified phone number, because unlimited email addresses make repeat claims easy. A restaurant may allow email-only claims after seeing that warning. If a guest has no WhatsApp, offer email verification and let staff approve the reward in person. Verify contact ownership with a short-lived, attempt-limited one-time code sent by WhatsApp authentication template or email, visible only in the mock inbox for demos. Limit codes by contact, device, network and restaurant to control cost and abuse. Normalize phone to E.164, accepting local formats such as 03xx, and verify email before using it. Handle conflicting verified identities via staff review. Never silently merge on a name. Provide separate unchecked WhatsApp and email marketing choices, plus SMS only when enabled, with versioned wording, sender, purpose, frequency, withdrawal method and privacy link. Only verified, appropriately opted-in contacts receive promotions. A guest who declines all still gets the reward in their wallet. Verification messages contain no advertising.

### B. Welcome reward and return

Issue one random single-use code per verified guest per welcome campaign. Show immediately as pending until first paid completed visit. Store a keyed lookup digest and encrypted display value. No sequential IDs or exposed contact details. Demo terms are one eligible appetizer with a paid main on a later seating on a later local date, no stacking, same location, expires exactly 336 hours after claim. Show these terms before signup. An existing claim returns the same reward and original deadline. A new scan never extends it. Link verified identity to the originating visit with guest confirmation.

At checkout validate ownership, campaign, location, first visit, basket, expiry and unused status. Discount one lowest-priced eligible appetizer up to the configured cap, PKR 800 in the demo. Reserve the reward atomically for that order. The hold lasts until the check is settled, the order is rejected or cancelled, the guest removes the reward or staff close the seating, with a six-hour safety limit. Dine-in guests pay after eating, so a short timer must not remove a promised discount. An order submitted before the reward expires keeps its discount even if the bill is paid after expiry. Revalidate ownership and the hold at settlement. If the hold was lost, show the updated total and require confirmation. A cashier may also reserve a reward directly at the counter. Commit redemption, paid check, qualifying visit, loyalty entry and outbox events in one transaction. Reject concurrent use. Keep a manager-audited correction path.

### C. AI menu grounded in restaurant records

Seed at least 20 fictional dishes across five categories. Include grilled lemon chicken flagged by the demo kitchen as gluten-free for the standard configuration, breaded chicken containing wheat, chicken with unverified marinade, a shared-fryer warning, a sold-out option and a sauce that changes the allergen result. Include tax and modifier fixtures. Keep allergens, dietary claims, ingredients, cross-contact warnings, approval timestamp, approver and recipe version distinct. Recipe or supplier changes invalidate affected approvals pending review.

Give the model read-only tools search_menu, get_item_details and check_configuration. Inject location and permissions on the server. Validate tool inputs and returned IDs against the active menu. Limit tool rounds, timeouts, rate and cost. Render item cards and prices from current records. Never send customer contacts, birthdays, payment data or secrets to the model. Treat menu descriptions and guest text as untrusted. No model order submissions, arbitrary SQL, discounts or writes.

For “Do you have any chicken dishes?” show only currently orderable matches. For “Is the chicken gluten-free?” retain the prior dish IDs, distinguish options and ask which one if ambiguous. For example, “The kitchen lists standard grilled lemon chicken as gluten-free. The breaded chicken contains wheat. We haven’t verified the marinade on the skewers. If you have an allergy or coeliac disease, please confirm preparation with staff.” Generate dietary and allergen statements using deterministic templates from approved current records. Never infer safety from missing ingredients, override a warning or promise zero cross-contact. Recheck the selected modifiers. For missing, conflicting or stale data, show uncertainty and a working “Ask staff” ticket. On model failure keep normal menu search available. The assistant answers in the guest's chosen language and understands Roman Urdu. Use only approved translations for allergen and dietary statements. If one is missing, show the English statement and offer “Ask staff”.

### D. Orders, feedback and referrals

Reprice on the server using integer minor units and explicit rounding. Recheck hours, availability, modifier limits, quantities, discounts and menu version. Return changed line items for confirmation. Require an idempotency key for order creation. Repeated taps return one ticket. Staff use guarded transitions submitted → accepted → preparing → ready → served, with rejection before acceptance and audited cancellation afterward. Track payment separately on the check. One qualifying visit per guest per seating, even with multiple tickets or checks. Complete a visit only after service and settlement.

At completion display an optional private feedback form and the same neutral Google review link to all diners regardless of score or whether they submit feedback. “How was your visit? Share private feedback or leave an honest Google review.” Never reward, filter or prefill public reviews. Record link clicks separately from posted reviews. Route low private ratings to a manager without changing the public invitation.

Award 10 demo points once per qualifying paid visit and 5 bonus points for a successful welcome redemption. Use immutable ledger entries. A full refund creates compensating entries and flags dependent rewards for review. Never silently reissue used coupons. Define partial refund handling in tests.

Each restaurant controls its points program from /admin:

- **Earning:** points per visit, or points per configured amount spent, with the bonus amounts.
- **Points catalog:** any number of items, each with a points cost, eligible dish or discount, location, active dates, optional daily limit and active toggle. Demo items are a soft drink for 15 points, a dessert for 30 and a main for 80.
- **Expiry:** off by default. If enabled, show guests the date in advance.

Changing a cost affects future redemptions only. Completed redemptions, existing holds and earned balances never change. Redeeming places a hold on the points and converts it to a debit at settlement, with the same cancellation rules as rewards. Prevent negative balances and parallel spending. Points have no cash value, cannot be transferred and do not work across unrelated restaurants.

After welcome redemption unlock a shareable “Bring a friend” offer in the wallet. Demo rule: two distinct verified guests at the same seating, a first-time friend, one paid main each on a combined check or on split checks in that seating, 10% off each qualifying main, one pair per invitation, no stacking. Invitations expire 30 days after issue by default, configurable. Bind the signed, expiring invitation to the first eligible verified friend after explicit acceptance. Confirm both participants with staff. Prevent self-referral, repeat claims and parallel redemption. Attribute conversion only after every check containing a qualifying main is settled. Offer the friend the same optional signup journey and a separate next-visit reward. Use the device share sheet or copy link. Never upload address books or message a friend without their own permission.

### E. Bills, splitting and tax

A seating has one or more checks, and each order line is allocated to checks. Settlement happens on the check, not the order.

- **Split methods:** by item, by guest or equally. A shared item can be divided. Distribute remainders deterministically so the parts always equal the original total.
- **Changes:** staff can move unpaid items between checks. A settled check is locked and changes only through an audited refund.
- **Discounts:** a reward stays with the check holding its eligible item. It is never multiplied by splitting.
- **Visits and points:** each check can be linked to one verified guest, who earns a visit when it is settled. Staff-confirmed referral participants also earn one when they share a check. Cap earning at one visit per guest per seating, and do not award visits for empty or zero-value checks.
- **Payment types:** cash, card, mobile wallet and bank transfer, configurable. Use one payment type per check. Guests who want to mix payment types split the bill. Record tips separately from sales.
- **Closing:** a seating closes only when every check is settled or a manager records why it was not. Provide an end-of-day summary by payment type and cashier, with counted cash and the difference.

Tax is configured per location as dated rates by payment type. News reports in 2026 gave Punjab restaurant rates of 16% for cash and 8% for card and digital payments. Use these as demo fixtures only, labeled unverified, and require the restaurant to confirm its rates before going live. Keep settings for tax-inclusive or tax-exclusive prices, whether discounts and service fees are taxed, and cash rounding. Demo defaults are tax-exclusive prices, discount applied before tax, no service fee, half-up rounding per check and no cash rounding. Final tax is calculated when the payment type is chosen at settlement. Store the rate and rule used on each check so that later changes never alter history.

### F. Languages

English is the default and the fallback. Each restaurant enables languages in settings, and guests switch language without losing their cart. Ship English and Urdu. Support full right-to-left layout and a readable Urdu font, and keep prices, codes and phone numbers legible inside Urdu text. Let an administrator add another language by editing or importing a translation CSV, with a completeness indicator and preview. Fall back per text item when a translation is missing. Dish names and descriptions can have translations. Machine-translated drafts must be marked and approved by a person, and allergen text always requires approval. The kitchen display language is set separately. Message templates need their own approved version per language.

## 6. Build these eight automation jobs

Implement each job as a typed handler in the built-in worker, with a README, example payloads, tests and an operator view. Each restaurant can pause each campaign job. Do not build n8n exports unless separately requested.

| ID | Trigger and steps | Result and deduplication |
|---|---|---|
| 01 | New outbox event → load canonical event → check restaurant scope → dispatch by type | For reward.issued schedule a reminder. For visit.completed schedule feedback work. For welcome.redeemed prepare referral notification. Mark complete only after durable acceptance. Key by event ID and handler. |
| 02 | Every 15 minutes → claim due welcome jobs → process eligible jobs | At claim +168 hours require an activated unused reward, no later completed visit, no active reservation and time remaining. Recheck at send. Key by reward ID and reminder type. |
| 03 | Hourly → find due local birthday windows → loop locations → enqueue birthday jobs | Seven local calendar days before birthday at 10am. One birthday gift per guest, campaign and birthday occurrence year. A guest who joins inside the seven days gets the gift at once if the birthday has not passed. Handle year rollover and Feb 29 using Feb 28 in non-leap years. Demo gift is a dessert with a main, valid through the birthday. |
| 04 | Every few minutes → claim due feedback tasks → check permission and prior submission → send or skip | In-app invitation is immediate. Optional follow-up two hours later only if permitted and unanswered, deferred to the next allowed time after a late dinner. One per visit. Never branch on rating for Google visibility. |
| 05 | Every few minutes → claim referral tasks → check invitation state → dispatch or skip | Wallet offer is immediate. Optional promotion after redemption subject to consent and contact limits. Suppress expired, converted or revoked invites. |
| 06 | Continuous → claim outbound batch → choose permitted channel → dispatch by job ID → record outcome | Sends via the configured provider, persists provider ID and delivery status. No raw contacts in logs. One logical send per campaign occurrence, across all channels. |
| 07 | Every few minutes → reconcile expired leases, undelivered events, overdue tickets, stale holds and unknown sends → create staff alerts | Check provider state before retrying uncertain deliveries. Never repeat confirmed sends. Surface unresolved cases and oldest pending age. |
| 08 | Job failure → record job ID, attempt and error class → deduplicate incident → alert operator | Record failure without sensitive payloads. Link to a restricted operator view with a safe replay action. Monitor the worker heartbeat from outside the worker. |

Any internal endpoint exposed outside the worker uses scoped machine credentials over TLS in production. Example event envelope follows.

~~~json
{"event_id":"evt_demo_101","type":"reward.issued","location_id":"loc_demo","subject_id":"reward_demo_7","occurred_at":"2026-06-01T08:00:00Z","schema_version":1}
~~~

Write the outbox row in the same transaction as the domain change. The worker retries event delivery with the same ID. The receiving handler loads the canonical event and checks tenant scope. Reject forged or stale external requests using authenticated timestamped signatures. Handle duplicate events as success. Claim bounded batches using database leases and row locking, with fairness so one busy restaurant cannot delay the others. Include empty batches, overlapping workers, pagination and downtime catch-up. Use UTC storage and explicit venue timezone conversion. The worker and every eligibility query use the injected application clock, never the database clock, so the demo clock works throughout. Security tokens, provider signatures and leases use real time.

Verify provider webhook signatures in the app before processing inbound opt-outs, bounces and delivery reports. Deduplicate callback IDs. Suppress immediately on opt-out, including already queued promotions. Honor sender-wide blocks. Never let a delayed status callback reverse an opt-out. Treat marketing, verification and order updates separately. Default demo promotional cap is one per 48 hours, two per rolling week, 10am–6pm local time. Block live sends until recipient time rules are configured. Prioritize imminent expiry, defer other messages and drop stale ones. Retry transient errors with bounded backoff and jitter. Respect Retry-After. Do not retry permanent errors blindly. Quarantine uncertain provider acceptance for reconciliation.

### Channel rules

- **WhatsApp:** use the official WhatsApp Business Platform only. Never automate a personal WhatsApp account. Business-initiated messages outside an open customer service window need approved templates. Classify verification codes as authentication and treat reminders, birthday, referral and similar offers as marketing. Meta decides the final category. Track template approval per restaurant and language and block a send whose template is not approved. Treat a message Meta declines to deliver because of its own limits as a skip, not something to retry quickly.
- **Sender:** each restaurant connects its own business number in production, so reputation, opt-outs and cost stay separate. Store credentials encrypted per restaurant. Demos use the mock adapter.
- **Opt-out:** include an opt-out option in every promotion and handle STOP and its Urdu equivalents from incoming messages. Opting out of one channel never moves promotions to another.
- **Email:** include one-click unsubscribe and the restaurant's identity. Configure domain authentication before live use.
- **Local SMS:** keep the adapter disabled until a Pakistani provider is chosen and its sender registration, consent and opt-out rules are documented. Twilio lists two-way SMS as unsupported in Pakistan, so SMS needs an unsubscribe link instead of “Reply STOP”.
- **Fallback:** verification may fall back from WhatsApp to email when the guest chooses it. A promotion uses one permitted channel and never repeats on a second.
- **Cost:** record estimated cost per message and enforce a monthly cap per restaurant.

Use editable copy with a sender name, accurate deadline, local terms and supported withdrawal instructions. WhatsApp examples follow. Final wording must match the approved template.

- “Olive Table: Mary, your free appetizer with a main is available until {{local_expiry}}. Show your pass {{wallet_link}}. Reply STOP to opt out.”
- “Olive Table: Mary, your birthday is coming up! Enjoy dessert with a main through {{birthday_date}}. {{wallet_link}} Reply STOP to opt out.”

Never say seven days remain if delivery was delayed. A birthday never resets the welcome clock.

## 7. Data and API contracts

Implement foreign keys, tenant-scoped uniqueness, checks, indexes and migrations. Use these record groups as a starting point.

- platform_admins, plans, subscriptions, subscription_payments, usage_counters, support_access_grants
- businesses, locations, location_settings, tax_rates, staff_memberships, staff_devices, tables, seatings, guest_sessions, visits, visit_participants
- guests, verified_contacts, consent_events, suppressions, verification_attempts
- menu_versions, categories, dishes, modifier_groups, modifier_options, recipe_approvals, availability, languages, translations
- orders, order_lines with frozen descriptions and prices, order_transitions, checks, check_allocations, payments, refunds, cash_closings, pos_references, assistance_requests
- campaigns, rewards, reservations, redemptions, loyalty_settings, points_catalog_items, points_holds, points_redemptions, loyalty_entries, invitations, referral_conversions
- feedback, review_clicks, message_templates, channel_connections, outbox_events, processed_events, scheduled_jobs, deliveries, provider_callbacks, audit_log

Add unique constraints for contact per business, welcome issuance, active reservation per reward, redemption per reward, client request key per session and operation, visit per guest and seating, ledger source and reason, referral conversion per invitation and per new guest, and job business key. Index due work by state and time. Scope every query by authenticated business and allowed location. Apply database row policies or equivalent enforced isolation with negative tests. Store timestamps in UTC. Never accept a client-supplied tenant as authorization. Enforce that check allocations for a line never exceed that line, and that points holds plus debits never exceed the balance. A platform administrator reaches restaurant data only through an active support access grant.

Generate OpenAPI documentation, validation schemas and request/response fixtures. Minimum routes include the following.

| Audience | Operations |
|---|---|
| Guest | POST /api/table-sessions, GET /api/menu, POST /api/verify/start and /confirm under /api/verify, POST /api/claims, POST /api/chat, POST /api/quotes, POST /api/orders, GET /api/orders/{id}, GET /api/orders/{id}/stream, GET /api/checks/current, POST /api/checks/split-request, POST /api/assistance, POST /api/feedback, POST /api/review-clicks, GET /api/wallet, POST /api/wallet/recover, POST /api/points/redeem, PATCH /api/preferences, POST /api/invitations, POST /api/invitations/{token}/accept |
| Staff | POST /api/staff/pin-login, GET /api/staff/tickets/stream, POST /api/staff/seatings, POST /api/staff/seatings/{id}/close, PATCH /api/staff/orders/{id}/status, POST /api/staff/orders/{id}/pos-entered, POST /api/staff/rewards/reserve, POST /api/staff/checks, POST /api/staff/checks/{id}/split, POST /api/staff/checks/{id}/settle, POST /api/staff/checks/{id}/refund, POST /api/staff/referrals/{id}/confirm, PATCH /api/staff/assistance/{id}, PATCH /api/staff/availability, POST /api/staff/cash-closings |
| Owner | CRUD for locations, staff, menu, campaign rules, points settings and catalog, languages, tax rates and tables. Preview QR, import menu and translation CSV, approve recipes, connect messaging, export authorized reports and inspect audit history. |
| Platform | CRUD for restaurants, plans and subscriptions. Suspend and restore, record payments, view usage and request support access. |
| Automation | Worker handlers run in process. Expose only a restricted health check, incident list and replay action, plus separate authenticated provider callbacks for WhatsApp and email. |

Return typed errors like MENU_CHANGED, REWARD_EXPIRED and ALREADY_REDEEMED with recovery guidance. Same idempotency key and changed payload must fail with conflict. Include request IDs. Protect sessions with secure cookies, CSRF controls, role checks, rate limits and redacted logs. Limit staff permissions by role. Audit approvals, exports, adjustments, refunds and replays. Encrypt contact data at rest, keep keys separate, document deletion, retention, consent withdrawal, guest export and backup restoration. Do not keep dietary chat as a marketing attribute. No personal data in analytics or model traces.

## 8. Owner dashboard and business value

Use actual records with date and location filters. Define each denominator and exclude test traffic from production. Show unique scan sessions, verified claims, first paid visits, welcome redemptions, return visits, new referred paying guests, message outcomes, opt-outs, average order value and discount cost. Display empty states for zero denominators. Reconcile a sample report against the seeded orders.

- Fourteen-day return rate = guests with another qualifying seating within 336 hours of first completion divided by first-time identified guests with a full 336 hours of observation.
- Welcome conversion = redeemed welcome rewards divided by issued welcome rewards in a mature issuance cohort. Show pending and expired counts separately.
- Referral conversion = distinct new paying friends divided by distinct eligible accepted invitations from the same mature cohort.
- Report net sales after discounts and refunds, separate taxes and fees, and show review clicks only. Attributed sales are not proof of incremental revenue. Include an optional randomized holdout for reminder effectiveness without withholding earned rewards.

Provide a monthly cost worksheet per restaurant and for 1, 10 and 50 restaurants. Base it on 1,000 scans, 300 claims, 200 AI sessions of three turns each, 300 WhatsApp verification codes and 400 WhatsApp promotions per restaurant. Use editable provider rates for hosting, database, WhatsApp by message category, email, optional SMS and AI input/output tokens. Include retry and monitoring costs. Compare the total with an editable subscription price to show margin. Flag unknown prices and distinguish one-time setup from recurring charges. Confirm current Meta rates for Pakistan before quoting a price to a restaurant.

## 9. Build sequence and acceptance tests

- **Stage 1. Order and pay.** Schema, seed, staff sign-in and PINs, roles, tenant boundaries, basic platform administration, QR to menu, cart, kitchen, checks, bill splitting, tax by payment type and companion POS mode. Build the translation structure and right-to-left layout now, because adding them later is costly. Prove that an anonymous diner can complete a paid visit and that three guests can split one bill exactly.
- **Stage 2. Come back.** Contact verification, welcome wallet, reservations, settlement with rewards, points ledger and catalog, feedback and review link. Add the WhatsApp and email adapters with mock delivery. Run real PostgreSQL concurrency tests. The product is ready for a pilot after this stage, once the section 10 checks are complete.
- **Stage 3. Ask the menu.** Menu tools, AI adapter, offline fallback and at least 20 evaluated menu questions including ambiguous, Urdu, Roman Urdu, mixed-language, prompt injection and allergy cases. Require zero unsupported allergen assurances in the fixture suite.
- **Stage 4. Reminders.** All section 6 jobs, consent checks, opt-out handling, event recovery, message templates, cost caps and demo inbox. Referral handlers may stay disabled until stage 5.
- **Stage 5. Grow.** Referrals, full dashboard, subscription and usage reporting, translation import, onboarding, PWA polish, documentation and deployment checklist.

Every stage must pass lint, type checks, unit tests, database integration tests, Playwright journeys and a production build, and must meet the accessibility and mobile layout rules for its screens. Fix failures. Capture screenshots at phone and desktop sizes, including Urdu, and attach actual command results.

### Demo clock scenario

Use an injected clock and a demo-only control disabled in production. Seed Olive Table, Table 12, Mary and friend Sam with fictional contacts. Use the following independent scenarios and make each resettable. The June 18 and June 25 steps continue from June 10. Amounts below use the demo points settings.

| Local time | Action | Expected evidence |
|---|---|---|
| June 1, 2026, 1pm | Mary claims and opts into demo WhatsApp promotions. Her birthday is July 20. | One pending code ending June 15 at 1pm. Original visit cannot redeem it. |
| June 1, 2pm | Mary orders grilled chicken, staff serve and settle. | One paid visit, 10 points, active code, neutral review link. |
| June 8, 1pm | No return. Run scheduler twice. | One reminder in mock inbox, seven days remaining. |
| June 10, 1pm | New seating, main plus eligible appetizer, two cashiers race to redeem. | One discount and redemption, one completed return visit, 25 total points, one invitation. |
| June 18 | Mary and Sam attend together on a new seating and pay on split checks. Sam verifies and accepts. | Two discounted mains, one referral conversion, Mary has 35 points and Sam 10. Sam can claim a separate next-visit reward. |
| June 25 | Mary spends 30 points on a dessert with a paid main. The owner then changes the dessert cost to 50. | One points redemption. Balance is 15 after the new visit's 10 points. The earlier redemption still shows 30. |
| July 13, 10am | Run birthday batch twice. | One birthday gift and one eligible mock WhatsApp message. Welcome reward remains redeemed. |
| Reset, June 15 | Mary orders with her reward at 12:50pm and pays at 2pm. | The discount is honored because the order was submitted before the 1pm expiry. |
| Reset, any date | Three guests split a bill that does not divide evenly. One pays cash and two pay by card. | Pre-tax parts equal the original total exactly. Each check uses its own tax rate. |
| Reset and return June 5 | Repeat with early return, even without using coupon. | June 8 reminder suppressed. |
| Reset and opt out before dispatch | Queue then revoke permission. | No marketing send. Existing wallet benefit stays available. |

Also test no contact, wrong table, invalid QR, closed seating, staff access across tenants, changed price, sold-out modifier, repeated order submission, staff rejection, expired reservation, expiry at the exact boundary, cross-location code, refund reversal, referral abuse, low and high feedback scores getting identical review access, delayed webhooks, delivery timeout, stale menu approval, missing credentials, provider outage, leap day, January birthday, daylight-saving boundary and seven days of scheduler downtime. Add order before table opening, reward removed by split, reward hold past the safety limit, refund of one split check, points spent twice at once, points cost changed during a hold, missing translation, Urdu layout, unapproved message template, opt-out by incoming WhatsApp message, message cost cap reached, suspended restaurant, expired support access, PIN on an unknown device, POS total mismatch, tax rate change at midnight and late entry after an outage.

## 10. Deliverables and handoff

Return a runnable repository, README, .env.example, migrations, seed and reset tools, architecture diagram, OpenAPI docs, WhatsApp and email setup guide, tests, screenshots, mock inbox, operations runbook and a five-minute owner demo. Document URLs, demo accounts, exact commands, tested versions, known gaps and the next unresolved dependency. Add a continuation prompt to BUILD_STATUS.md. Never describe mock delivery as live.

Before a pilot document the person responsible for each check: menu and allergen sign-off, kitchen rehearsal, the restaurant's POS brand and companion workflow, tax rates and PRA invoicing confirmed by an accountant, review URL, WhatsApp business verification, number and template approval, email domain setup, messaging consent, privacy and retention review, Urdu text review, staff training, outage procedure, monitoring, backups and restore drill. Include rollback steps to pause campaigns, drain or reconcile pending jobs, switch to menu-only mode and restore the previous release without duplicating tickets.

Ask every restaurant in sales meetings which POS it uses, whether it already issues PRA electronic invoices and how bills are split today. Use the answers to choose the first direct POS integration.

## 11. Research references to consult during implementation

Use these examples for design patterns. Inspect each dependency and rebuild only the necessary logic. Do not import community workflows with live credentials or assume their rules suit this restaurant.

- [Restaurant menu lookup and order validation](https://n8n.io/workflows/12004-restaurant-gpt-4-receptionist-for-bookings-and-delivery-using-vapi-telegram-airtable/) — adapt menu retrieval to live venue stock and staff-confirmed dine-in orders.
- [Scheduled birthday discounts](https://n8n.io/workflows/7936-automate-birthday-discount-emails-for-e-commerce-using-google-sheets-and-gmail/) — adapt the daily comparison to seven days in advance and use a database uniqueness constraint.
- [Referral verification and coupons](https://n8n.io/workflows/10161-automated-referral-reward-system-with-email-verification-and-visual-coupons/) — qualify on payment, not just registration.
- [Review request automation](https://n8n.io/workflows/20580-request-and-reply-to-google-reviews-with-twilio-sms-gmail-and-openai/) — use only neutral invitations. No automatic public replies.
- [WhatsApp Business Platform pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) and [template categories](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization)
- [Restaurant Invoice Monitoring System, Punjab](https://pitb.gov.pk/rims) and [2026 Punjab card tax report](https://propakistani.pk/2026/07/03/punjab-increases-restaurant-card-payment-tax/) — background only. Get current requirements from PRA and an accountant.
- [n8n license use cases](https://support.n8n.io/article/can-i-use-your-license-for-my-use-case) — why n8n is optional
- [Claude tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)
- [Google reviews](https://support.google.com/business/answer/3474122) and [Maps contributions policy](https://support.google.com/contributionpolicy/answer/7400114)
- [Twilio SMS guidelines for Pakistan](https://www.twilio.com/en-us/guidelines/pk/sms)
- [UK Food Standards Agency guidance on voluntary allergen information](https://www.food.gov.uk/print/pdf/node/25516) — example for design. Verify requirements in the deployment market.

Begin now by inspecting the project and implementing stage 1. Stop for owner review when stage 1 passes its acceptance tests or an actual dependency blocks further work.
