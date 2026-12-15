# TableLoop | Claude Code implementation prompt

Act as my lead full-stack engineer, restaurant operations analyst, UX designer and QA engineer. Build a working restaurant retention product with a customer website, installable mobile web app, kitchen display, cashier interface, owner dashboard and n8n workflow exports. Use TableLoop as a replaceable working name. Work directly in the current project. Produce working software, migrations, tests and instructions. A plan or landing page alone is incomplete.

## 1. How to work

Inspect the repository and its instructions first. Preserve existing work and compatible technology. In an empty project, choose compatible stable versions, document them and commit a lockfile. Write a short plan and acceptance checklist in BUILD_STATUS.md, then immediately implement the first vertical slice. Continue through all phases. After each phase run tests, fix failures, update the checklist and record the next command. If context runs short, save progress so another session can resume. Avoid unnecessary questions. Use the demo defaults below and record assumptions. If a dependency is unavailable, implement its interface, mock and contract tests, continue elsewhere and report the exact limitation.

Keep development local. No production deployment, real customer imports, paid API calls, outgoing messages or live charges without explicit authorization. Use fictional data. Do not claim tests, third-party imports, publishing or provider delivery succeeded without execution evidence. Never put secrets in the repository, browser bundle, prompt, workflow JSON or logs.

## 2. What a successful demo looks like

A restaurant owner can show this in five minutes on two devices. A guest scans Table 12, claims an optional free appetizer, finds suitable chicken dishes, orders and sees the kitchen acknowledge the ticket. Staff serve and settle the bill. The guest sees a neutral review invitation. The owner advances a demo clock to see a reminder, a second visit, single-use redemption, points, a shared offer and a new paying guest. The owner can trace each result to a real order or event. Anonymous guests can browse and order just as easily.

Start with a single pilot location and a second isolated business for security tests. Support multiple locations per brand. Default rewards to the issuing location. Configure store name, logo, hours, IANA timezone, language, currency, taxes, service fee, contact details, review URL, campaign terms and sender identity. Demo in English with Asia/Karachi and PKR, plus an America/New_York USD test fixture. These are examples. Require explicit market configuration for production. No assumptions about tax rules, local messaging availability or regulatory compliance.

## 3. Architecture and boundaries

- Use a TypeScript monorepo with Next.js App Router, React, accessible components, Tailwind, Zod, PostgreSQL, SQL migrations and a small background worker. Use a maintained authentication library for staff. Provide Docker Compose for local services, a mock SMS/email inbox and an optional pinned n8n instance. Include one documented startup command and a reset script restricted to disposable demo databases.
- Build the customer experience as a responsive installable PWA with manifest, icons, HTTPS guidance and a service worker. A scan opens an ordinary web URL without installation. Cache public assets only. Label any cached menu as stale. Never cache private data or queue orders offline. A native app store release is outside this MVP. Keep the API reusable by a later Expo app.
- The application owns identity, consent, eligibility, prices, orders, reward and points transactions, scheduling records and provider delivery state. n8n coordinates scheduled and event-driven processes via narrow authenticated endpoints. No direct n8n writes to balances or orders. An outage must leave dining, order handling and redemption usable.
- Provide a local runner for the same automation handlers when n8n is off. AUTOMATION_DRIVER=local|n8n selects one scheduler. Persist tasks in PostgreSQL with unique business keys so accidental overlap is safe. Use SSE with reconnect and polling fallback for tickets. Start with pay at counter and manual staff settlement. Do not assume any POS, card processor or printer. Define a POS adapter and a fake implementation, with a future mapping for external ticket ID, item IDs, modifiers, settlement, void and refund.
- Use the Anthropic SDK behind a server-only menu assistant adapter and a deterministic offline adapter. Use Twilio and an email provider behind separate server-only delivery adapters with mock defaults. Confirm current API versions, target market support and provider requirements before enabling. No vector database is necessary for the demo menu.

## 4. Screens and interaction design

Design a warm restaurant experience with cream, dark olive, charcoal and a restrained citrus accent. Provide polished typography, generous spacing, realistic local fixture illustrations or licensed assets, clear prices and no fake testimonials. Use accessible contrast, keyboard focus, readable status labels, 44px tap targets, screen reader announcements and reduced motion. Test 360px, 390px, tablet and desktop. Use skeleton, empty, retry, offline, expired and permission-denied states.

1. Public website at / with a working demo route, product walkthrough and restaurant sign-in. Each venue gets a branded public menu and store information page. No invented revenue claims.
2. /t/[opaqueToken] opens a branded table page showing venue and table number. Offer “A free appetizer on your next visit” with equally visible “Claim offer” and “View menu” actions. No forced account, app install, birthday or marketing. Remember dismissal for the session. Provide “Wrong table?” and staff assistance.
3. Menu shows category tabs, search, dietary filters, available items, prices, a prominent “Ask the menu” input, suggested questions, item details and sticky cart. Chat and browsing share cart and menu state. Show modifier costs before adding. Preserve cart through navigation and recoverable errors.
4. Checkout shows table, quantities, modifiers, notes, discount, taxes, fees, total and “Place order · Pay at counter”. Order tracker distinguishes waiting for staff from accepted, preparing, ready and served. A denied order gets a reason and recovery action.
5. /wallet uses verified access. Show codes as QR and text, terms, exact local expiry, eligible items, points history, preferences and referral share button. Provide a recovery path without putting personal data in URLs.
6. /kitchen provides a high-contrast board with table, elapsed time, modifiers, prominent allergy notes and guarded status actions. /staff manages table sessions, verifies offers, settles bills and handles disputes. Kitchen sees no marketing profiles.
7. /admin includes guided onboarding, menu editor with CSV preview and row errors, allergen approval, availability toggle, table QR print sheets, staff roles, customer history, campaign editor with test preview, event timeline, feedback inbox, analytics and failed-job recovery. No decorative controls. Disable unfinished integrations with a reason.

## 5. Implement the guest journey with these business rules

### A. Table and identity

Generate high-entropy revocable table tokens with a printable PDF per venue. QR identifies a table only. Bind each guest to a separate short-lived session within a staff-managed seating. For the pilot, allow requests from a scan but require staff acceptance before preparation. Reject stale seating IDs and block access to previous diners’ orders. Rate-limit abuse. Rotating a QR invalidates the old link. Do not invalidate a legitimate guest’s private receipt when staff closes seating.

Ask for first name, phone, email and birthday month/day. Require only first name and one verified contact to claim. Verify contact ownership with a short-lived, attempt-limited one-time code, visible only in the mock inbox for demos. Normalize phone to E.164 and verify email before using it. Handle conflicting verified identities via staff review. Never silently merge on a name. Separate unchecked SMS and email marketing choices with versioned wording, sender, purpose, frequency, withdrawal method and privacy link. Only verified, appropriately opted-in contacts receive promotions. A guest who declines both still gets the reward in their wallet. Verification messages contain no advertising.

### B. Welcome reward and return

Issue one random single-use code per verified guest per welcome campaign. Show immediately as pending until first paid completed visit. Store a keyed lookup digest and encrypted display value. No sequential IDs or exposed contact details. Demo terms are one eligible appetizer with a paid main on a later seating on a later local date, no stacking, same location, expires exactly 336 hours after claim. Show these terms before signup. An existing claim returns the same reward and original deadline. A new scan never extends it. Link verified identity to the originating visit with guest confirmation.

At checkout validate ownership, campaign, location, first visit, basket, expiry and unused status. Discount one lowest-priced eligible appetizer up to the configured cap. Reserve atomically for that order for up to ten minutes or expiry, whichever comes first. Release on cancellation or timeout. Revalidate at settlement. If expired, require the updated total to be confirmed before settlement. Commit redemption, paid order, qualifying visit, loyalty entry and outbox events in one transaction. Reject concurrent use. Keep a manager-audited correction path.

### C. AI menu grounded in restaurant records

Seed at least 20 fictional dishes across five categories. Include grilled lemon chicken flagged by the demo kitchen as gluten-free for the standard configuration, breaded chicken containing wheat, chicken with unverified marinade, a shared-fryer warning, a sold-out option and a sauce that changes the allergen result. Include tax and modifier fixtures. Keep allergens, dietary claims, ingredients, cross-contact warnings, approval timestamp, approver and recipe version distinct. Recipe or supplier changes invalidate affected approvals pending review.

Give the model read-only tools search_menu, get_item_details and check_configuration. Inject location and permissions on the server. Validate tool inputs and returned IDs against the active menu. Limit tool rounds, timeouts, rate and cost. Render item cards and prices from current records. Never send customer contacts, birthdays, payment data or secrets to the model. Treat menu descriptions and guest text as untrusted. No model order submissions, arbitrary SQL, discounts or writes.

For “Do you have any chicken dishes?” show only currently orderable matches. For “Is the chicken gluten-free?” retain the prior dish IDs, distinguish options and ask which one if ambiguous. For example, “The kitchen lists standard grilled lemon chicken as gluten-free. The breaded chicken contains wheat. We haven’t verified the marinade on the skewers. If you have an allergy or coeliac disease, please confirm preparation with staff.” Generate dietary and allergen statements using deterministic templates from approved current records. Never infer safety from missing ingredients, override a warning or promise zero cross-contact. Recheck the selected modifiers. For missing, conflicting or stale data, show uncertainty and a working “Ask staff” ticket. On model failure keep normal menu search available.

### D. Orders, feedback and referrals

Reprice on the server using integer minor units and explicit rounding. Recheck hours, availability, modifier limits, quantities, discounts and menu version. Return changed line items for confirmation. Require an idempotency key for order creation. Repeated taps return one ticket. Staff use guarded transitions submitted → accepted → preparing → ready → served, with rejection before acceptance and audited cancellation afterward. Track payment separately. One qualifying visit per guest per seating, even with multiple tickets. Complete a visit only after service and settlement.

At completion display an optional private feedback form and the same neutral Google review link to all diners regardless of score or whether they submit feedback. “How was your visit? Share private feedback or leave an honest Google review.” Never reward, filter or prefill public reviews. Record link clicks separately from posted reviews. Route low private ratings to a manager without changing the public invitation.

Award 10 demo points once per qualifying paid visit and 5 bonus points for a successful welcome redemption. Use immutable ledger entries. A full refund creates compensating entries and flags dependent rewards for review. Never silently reissue used coupons. Define partial refund handling in tests.

After welcome redemption unlock a shareable “Bring a friend” offer in the wallet. Demo rule: two distinct verified guests at the same seating, a first-time friend, one paid main each on a combined check, 10% off each qualifying main, one pair per invitation, no stacking. Bind the signed, expiring invitation to the first eligible verified friend after explicit acceptance. Confirm both participants with staff. Prevent self-referral, repeat claims and parallel redemption. Attribute conversion only after settlement. Offer the friend the same optional signup journey and a separate next-visit reward. Use the device share sheet or copy link. Never upload address books or message a friend without their own permission.

## 6. Build and export these eight n8n workflows

Deliver one disabled, importable JSON file per numbered workflow in /automation/n8n plus README, example payloads, credential map, test instructions and an error workflow binding guide. Use current built-in nodes compatible with the pinned version. Inspect actual node definitions. No invented node parameters, embedded credentials or production identifiers. Validate JSON, connections and imports in a disposable instance if available. Document which workflows were executed. Use these node sequences as implementation specifications.

| ID | Trigger and node sequence | Result and deduplication |
|---|---|---|
| 01 | Authenticated Webhook → HTTP Request to accept event ID → Switch by canonical event type → dispatch handler → Respond to Webhook | For reward.issued schedule a reminder. For visit.completed schedule feedback work. For welcome.redeemed prepare referral notification. Return success only after durable acceptance. Key by event ID and handler. |
| 02 | Schedule Trigger every 15 minutes → HTTP Request for due welcome jobs → split items → process eligible jobs | At claim +168 hours require an activated unused reward, no later completed visit, no active reservation and time remaining. Recheck at send. Key by reward ID and reminder type. |
| 03 | Hourly Schedule Trigger → fetch due local birthday windows → loop locations → enqueue birthday jobs | Seven local calendar days before birthday at 10am. One birthday gift per guest, campaign and birthday occurrence year. Handle year rollover and Feb 29 using Feb 28 in non-leap years. Demo gift is a dessert with a main, valid through the birthday. |
| 04 | Schedule Trigger → claim due feedback tasks → branch on permission and prior submission → send via application or skip | In-app invitation is immediate. Optional follow-up two hours later only if permitted and unanswered. One per visit. Never branch on rating for Google visibility. |
| 05 | Schedule Trigger → claim referral tasks → check invitation state → dispatch or skip | Wallet offer is immediate. Optional promotion after redemption subject to consent and contact limits. Suppress expired, converted or revoked invites. |
| 06 | Schedule Trigger → claim outbound batch → loop → POST dispatch by job ID → Switch on recorded outcome | Application sends via configured provider, persists provider ID and delivery status. No raw contacts in n8n. One logical send per campaign occurrence. |
| 07 | Schedule Trigger → reconcile expired leases, undelivered events, overdue tickets and unknown sends → create staff alerts | Check provider state before retrying uncertain deliveries. Never repeat confirmed sends. Surface unresolved cases and oldest pending age. |
| 08 | Error Trigger → select only workflow ID, execution ID and error class → POST internal incident → deduplicate alert | Record failure without sensitive payloads. Link to a restricted operator view with a safe replay action. Monitor scheduler heartbeat separately. |

All workflow calls use scoped machine credentials over TLS in production. Example event envelope follows.

~~~json
{"event_id":"evt_demo_101","type":"reward.issued","location_id":"loc_demo","subject_id":"reward_demo_7","occurred_at":"2026-06-01T08:00:00Z","schema_version":1}
~~~

Write the outbox row in the same transaction as the domain change. The application worker retries event delivery with the same ID. The receiving handler loads the canonical event and checks tenant scope. Reject forged or stale requests using authenticated timestamped signatures or a secured gateway. Handle duplicate events as success. Claim bounded batches using database leases and row locking. Include empty batches, overlapping workers, pagination and downtime catch-up. Use UTC storage and explicit venue timezone conversion. No long-lived per-guest Wait nodes.

Verify provider webhook signatures in the app before processing inbound opt-outs, bounces and delivery reports. Deduplicate callback IDs. Suppress immediately on opt-out, including already queued promotions. Honor sender-wide blocks. Never let a delayed status callback reverse an opt-out. Treat marketing, verification and order updates separately. Default demo promotional cap is one per 48 hours, two per rolling week, 10am–6pm local time. Block live sends until recipient time rules are configured. Prioritize imminent expiry, defer other messages and drop stale ones. Retry transient errors with bounded backoff and jitter. Respect Retry-After. Do not retry permanent errors blindly. Quarantine uncertain provider acceptance for reconciliation.

Use editable copy with a sender name, accurate deadline, local terms and supported withdrawal instructions. Examples for a market supporting STOP follow.

- “Olive Table: Mary, your free appetizer with a main is available until {{local_expiry}}. Show your pass {{wallet_link}}. Reply STOP to opt out.”
- “Olive Table: Mary, your birthday is coming up! Enjoy dessert with a main through {{birthday_date}}. {{wallet_link}} Reply STOP to opt out.”

Never say seven days remain if delivery was delayed. A birthday never resets the welcome clock.

## 7. Data and API contracts

Implement foreign keys, tenant-scoped uniqueness, checks, indexes and migrations. Use these record groups as a starting point.

- businesses, locations, staff_memberships, tables, seatings, guest_sessions, visits, visit_participants
- guests, verified_contacts, consent_events, suppressions, verification_attempts
- menu_versions, categories, dishes, modifier_groups, modifier_options, recipe_approvals, availability
- orders, order_lines with frozen descriptions and prices, order_transitions, payments, refunds, assistance_requests
- campaigns, rewards, reservations, redemptions, loyalty_entries, invitations, referral_conversions
- feedback, review_clicks, outbox_events, processed_events, scheduled_jobs, deliveries, provider_callbacks, audit_log

Add unique constraints for contact per business, welcome issuance, active reservation per reward, redemption per reward, client request key per session and operation, visit per guest and seating, ledger source and reason, referral conversion per invitation and per new guest, and job business key. Index due work by state and time. Scope every query by authenticated business and allowed location. Apply database row policies or equivalent enforced isolation with negative tests. Store timestamps in UTC. Never accept a client-supplied tenant as authorization.

Generate OpenAPI documentation, validation schemas and request/response fixtures. Minimum routes include the following.

| Audience | Operations |
|---|---|
| Guest | POST /api/table-sessions, GET /api/menu, POST /api/verify/start and /confirm under /api/verify, POST /api/claims, POST /api/chat, POST /api/quotes, POST /api/orders, GET /api/orders/{id}, POST /api/feedback, GET /api/wallet, PATCH /api/preferences, POST /api/invitations/{token}/accept |
| Staff | POST /api/staff/seatings, PATCH /api/staff/orders/{id}/status, POST /api/staff/rewards/reserve, POST /api/staff/orders/{id}/settle, POST /api/staff/orders/{id}/refund, PATCH /api/staff/availability |
| Owner | CRUD for locations, staff, menu, campaign rules and tables. Preview QR, import CSV, approve recipes, export authorized reports and inspect audit history. |
| Automation | POST /internal/events/accept, /internal/jobs/claim, /internal/jobs/{id}/process, /internal/deliveries/{id}/dispatch, /internal/reconcile, /internal/incidents. Separate authenticated provider callbacks. |

Return typed errors like MENU_CHANGED, REWARD_EXPIRED and ALREADY_REDEEMED with recovery guidance. Same idempotency key and changed payload must fail with conflict. Include request IDs. Protect sessions with secure cookies, CSRF controls, role checks, rate limits and redacted logs. Limit staff permissions by role. Audit approvals, exports, adjustments, refunds and replays. Encrypt contact data at rest, keep keys separate, document deletion, retention, consent withdrawal, guest export and backup restoration. Do not keep dietary chat as a marketing attribute. No personal data in analytics or model traces.

## 8. Owner dashboard and business value

Use actual records with date and location filters. Define each denominator and exclude test traffic from production. Show unique scan sessions, verified claims, first paid visits, welcome redemptions, return visits, new referred paying guests, message outcomes, opt-outs, average order value and discount cost. Display empty states for zero denominators. Reconcile a sample report against the seeded orders.

- Fourteen-day return rate = guests with another qualifying seating within 336 hours of first completion divided by first-time identified guests with a full 336 hours of observation.
- Welcome conversion = redeemed welcome rewards divided by issued welcome rewards in a mature issuance cohort. Show pending and expired counts separately.
- Referral conversion = distinct new paying friends divided by distinct eligible accepted invitations from the same mature cohort.
- Report net sales after discounts and refunds, separate taxes and fees, and show review clicks only. Attributed sales are not proof of incremental revenue. Include an optional randomized holdout for reminder effectiveness without withholding earned rewards.

Provide a monthly cost worksheet for 1,000 scans, 300 claims, 200 AI sessions of three turns each and 400 promotional SMS segments. Use editable provider rates for hosting, database, workflow executions, verification, SMS segments, email and input/output tokens. Include retry and monitoring costs. Flag unknown prices and distinguish one-time setup from recurring charges. Do not assume the reel’s sale price is profit or guaranteed market value.

## 9. Build sequence and acceptance tests

1. Implement schema, seed, staff auth, tenant boundaries, QR-to-menu, cart, kitchen and cashier. Prove that an anonymous diner can complete a paid visit.
2. Add contact verification, welcome wallet, reservation, settlement, ledger, feedback and referral. Run real PostgreSQL concurrency tests.
3. Add menu tools, AI adapter, offline fallback and at least 20 evaluated menu questions including ambiguous, mixed-language, prompt injection and allergy cases. Require zero unsupported allergen assurances in the fixture suite.
4. Implement the local scheduler, n8n exports, provider adapters, consent checks, event recovery and demo inbox. Verify parity of business outcomes between runners.
5. Finish dashboard, accessibility, mobile layout, PWA, onboarding, documentation and deployment checklist. Run lint, type checks, unit tests, database integration tests, Playwright journeys and a production build. Fix failures. Capture screenshots at phone and desktop sizes and attach actual command results.

### Demo clock scenario

Use an injected clock and a demo-only control disabled in production. Seed Olive Table, Table 12, Mary and friend Sam with fictional contacts. Use the following independent scenarios and make each resettable.

| Local time | Action | Expected evidence |
|---|---|---|
| June 1, 2026, 1pm | Mary claims and opts into demo SMS. Her birthday is July 20. | One pending code ending June 15 at 1pm. Original visit cannot redeem it. |
| June 1, 2pm | Mary orders grilled chicken, staff serve and settle. | One paid visit, 10 points, active code, neutral review link. |
| June 8, 1pm | No return. Run scheduler twice. | One reminder in mock inbox, seven days remaining. |
| June 10, 1pm | New seating, main plus eligible appetizer, two cashiers race to redeem. | One discount and redemption, one completed return visit, 25 total points, one invitation. |
| June 18 | Mary and Sam attend together on a new seating. Sam verifies and accepts. | Two discounted mains, one referral conversion, Sam can claim a separate next-visit reward. |
| July 13, 10am | Run birthday batch twice. | One birthday gift and one eligible mock SMS. Welcome reward remains redeemed. |
| Reset and return June 5 | Repeat with early return, even without using coupon. | June 8 reminder suppressed. |
| Reset and opt out before dispatch | Queue then revoke permission. | No marketing send. Existing wallet benefit stays available. |

Also test no contact, wrong table, invalid QR, closed seating, staff access across tenants, changed price, sold-out modifier, repeated order submission, staff rejection, expired reservation, expiry at the exact boundary, cross-location code, refund reversal, referral abuse, low and high feedback scores getting identical review access, delayed webhooks, delivery timeout, stale menu approval, missing credentials, provider outage, leap day, January birthday, daylight-saving boundary and seven days of scheduler downtime.

## 10. Deliverables and handoff

Return a runnable repository, README, .env.example, migrations, seed and reset tools, architecture diagram, OpenAPI docs, n8n exports and credentials guide, tests, screenshots, mock inbox, operations runbook and a five-minute owner demo. Document URLs, demo accounts, exact commands, tested versions, known gaps and the next unresolved dependency. Add a continuation prompt to BUILD_STATUS.md. Never describe mock delivery as live.

Before a pilot document the owner responsible for each check: menu and allergen sign-off, kitchen rehearsal, printer or POS mapping if needed, review URL, location-specific messaging consent and sender registration, privacy and retention review, staff training, monitoring, backups and restore drill. Confirm n8n commercial terms for the chosen hosting model before offering a managed multi-client service. Include rollback steps to pause campaigns, drain or reconcile pending jobs, switch to menu-only mode and restore the previous release without duplicating tickets.

## 11. Research references to consult during implementation

Use these examples for design patterns. Inspect each dependency and rebuild only the necessary logic. Do not import community workflows with live credentials or assume their rules suit this restaurant.

- [Restaurant menu lookup and order validation](https://n8n.io/workflows/12004-restaurant-gpt-4-receptionist-for-bookings-and-delivery-using-vapi-telegram-airtable/) — adapt menu retrieval to live venue stock and staff-confirmed dine-in orders.
- [Scheduled birthday discounts](https://n8n.io/workflows/7936-automate-birthday-discount-emails-for-e-commerce-using-google-sheets-and-gmail/) — adapt the daily comparison to seven days in advance and use a database uniqueness constraint.
- [Referral verification and coupons](https://n8n.io/workflows/10161-automated-referral-reward-system-with-email-verification-and-visual-coupons/) — qualify on payment, not just registration.
- [Review request automation](https://n8n.io/workflows/20580-request-and-reply-to-google-reviews-with-twilio-sms-gmail-and-openai/) — use only neutral invitations. No automatic public replies.
- [n8n Schedule Trigger](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger/) and [licensing](https://docs.n8n.io/sustainable-use-license/)
- [Claude tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)
- [Google reviews](https://support.google.com/business/answer/3474122) and [Maps contributions policy](https://support.google.com/contributionpolicy/answer/7400114)
- [Twilio messaging policy](https://www.twilio.com/en-us/legal/messaging-policy) and [consent example](https://www.twilio.com/docs/api/errors/30830)
- [UK Food Standards Agency guidance on voluntary allergen information](https://www.food.gov.uk/print/pdf/node/25516) — example for design. Verify requirements in the deployment market.

Begin now by inspecting the project and implementing phase one. Continue until all phases are complete or an actual dependency blocks further work.
