# TableLoop

QR ordering for restaurants that already have a POS. Guests scan, order and split the bill from their phones, then come back for a free starter and points, and bring friends. All five stages of `docs/BUILD_SPEC.md`. `BUILD_STATUS.md` lists what is still missing.

## First time on a new computer

Install [Node.js](https://nodejs.org) 22 or newer and [Git](https://git-scm.com). Then:

```sh
git clone https://github.com/arslan-jpeg/TableLoop.git
cd TableLoop
npm ci
```

The repository is private: you need an invitation, and you must accept it first. The database and demo data are created on the first start.

## Start the demo

Double-click **Start Demo.bat**, or run `npm run demo`. Keep the window open. It prints two addresses: one for this computer and one for phones on the same Wi-Fi.

The first time, Windows may ask whether Node.js can use the network. Tick **both private and public networks**, then choose **Allow**. If you miss this, phones will not connect. Use this only on Wi-Fi you trust, such as your own hotspot.

Stop with Ctrl+C. To return to fresh demo data, stop the demo and double-click **Reset Demo.bat**.

## Demo accounts

The password for all of them is `demo1234`. They are fictional and for local demos only.

| Who | Email | Opens |
|---|---|---|
| Restaurant owner | owner@olive.test | Admin |
| Manager | manager@olive.test | Tables |
| Cashier | cashier@olive.test | Tables and payment |
| Waiter | waiter@olive.test | Tables |
| Kitchen | kitchen@olive.test | Kitchen |
| You, the platform operator | platform@tableloop.test | All restaurants |

PINs on a registered tablet: manager 1111, cashier 2222, waiter 3333, kitchen 4444. The second restaurant uses `@saffron.test`.

## Five-minute owner demo

Before you go: reset the data, close Chrome tabs you do not need, and place one printed QR code. Use your own phone hotspot if you can, because some restaurant Wi-Fi blocks phones from reaching a laptop. **Connect the laptop first, then start the demo, then print the codes**, because the codes contain the laptop's current address.

1. **Kitchen on the laptop.** Sign in as kitchen and choose *Turn on sound*.
2. **The owner scans Table 12** with their own phone and opens the menu. Switch it to Urdu and back.
3. **Ask the menu:** "Any chicken dishes?", then "kam mirch wala chicken", then "lemon chicken with soy glaze, is it gluten free?", then "is it halal?". Point out that it says when the kitchen has not checked something, and offers staff instead of guessing.
4. **Order** with an allergy note. The kitchen rings. Accept it and show the owner their phone updating.
5. **Scan with a second phone** and order something else. Mark both orders served.
6. **Split the bill** from the phone. In a second browser, such as Edge, sign in as cashier, open the bill, choose *By guest* and take one cash and one card payment. Show that the tax differs.
7. **Sign in as owner** and show today's sales, changing a price, and marking a dish sold out.

## Two-minute rewards demo

Nothing is really sent. Codes appear on the laptop under **Admin → Demo tools**. Use a made-up number such as 0300 1234567.

1. Scan a free table and choose *Claim offer*. Enter a name and number, then the code from *Demo tools*.
2. Order a main course, mark it served and take the payment. Choose the guest under *Who earns the points?* and close the table. The phone asks for feedback and shows 10 points.
3. In *Demo tools*, choose *Next week*.
4. Scan again. The phone is recognised. Under *Rewards* choose *Use now*, then order a starter and a main course. The starter comes off the bill, and the cashier sees the exact discount to enter in the POS.
5. After payment the guest has 25 points. Under *Admin → Rewards*, show the owner that they choose what points buy and the price.
6. Choose *Back to today* when you finish.

## One-minute reminder demo

1. Claim the offer as above. Tick *Send me offers on WhatsApp* and choose a birthday 14 days from today. Pay the bill and close the table.
2. In *Demo tools*, choose *Next week*. The inbox shows the free starter reminder. In the evening, press *Next day* once more, because messages go out only from 10am to 6pm.
3. Press *Next day* three times. The birthday message arrives, and the dessert is on the guest's *Rewards* page.
4. Choose *Reply STOP as the guest*. Then open *Admin → Messages* to show that the guest gets no more offers, and that the owner controls wording, hours and cost.

Say clearly that this is a practice inbox. Real WhatsApp is not connected yet.

## One-minute reports demo

1. In *Demo tools*, choose *Add a sample month*. Do this before the owner arrives. **Say that these bills are made up.**
2. Open *Reports*. Show daily sales, how many guests came back, and *Download bills (CSV)* to compare with their POS.

The sample month adds about 30 made-up guests. Reset the demo to remove them.

## One-minute friend demo

1. After a guest has used the free starter and paid, their *Rewards* page shows *Bring a friend*.
2. Choose *Next day*. Both phones scan the same table. On the second phone, join under *Rewards* with a new number, tap *Did a friend invite you?* and type the code.
3. As cashier, open the table and choose *Both are here*. Order one main course each. Both get 10% off.

The link itself works on phones only when the demo was started on the same Wi-Fi.

Ask each owner: which POS do you use, do you already issue PRA electronic invoices, and how do guests split bills today?

## Commands

| Command | What it does |
|---|---|
| `npm run demo` | Database, data and website |
| `npm run build` | Rebuild after changing code |
| `npm run dev` | Development mode |
| `npm run reset` | Deletes and recreates the demo data |
| `npm test` | Money, isolation, order, bill, reward, reminder, referral, report, import and assistant tests on real PostgreSQL |
| `npm run e2e` | Full journeys in Microsoft Edge, with screenshots in `docs/screenshots` |
| `npm run eval:ai` | Checks the optional paid AI against the same questions. Costs money, so it asks for `-- --yes` |
| `npm run worker` | Reminders on their own, for a real server. The demo already includes them |
| `npm run setup:live` | Prepares a real server's database. Not for the demo |
| `npm run openapi` | Rewrites the API list in `docs/openapi.json` |
| `npm run typecheck` | Type checks |

Everything, including the database (`.data/pg`), stays in this folder on D:. Docker is not needed.

## Guides

| File | For |
|---|---|
| `docs/DEPLOYMENT.md` | Going live, with a checklist |
| `docs/OPERATIONS.md` | Payments, backups and fixing problems |
| `docs/MESSAGING.md` | What WhatsApp and email still need |
| `docs/AUTOMATION.md` | Reminders |
| `docs/ARCHITECTURE.md` | How the code works |

## How it fits together

- `src/app` screens, `src/server` business rules and API, `src/lib` shared money and language code, `db/migrations` schema.
- The website connects to PostgreSQL as a limited user. Row policies hide every other restaurant, even if a query forgets to filter.
- All money is whole paisa. Bills are split exactly, and the database refuses to bill an item twice.
- Reminders run in a background worker. `docs/AUTOMATION.md` explains each job.
- The menu assistant is rule-based and runs offline at no cost. `tests/menu-questions.ts` holds its test questions: add any real one it answers badly.
- Paid AI is optional and off. It needs `ASSISTANT_AI=on`, an Anthropic key and a monthly limit for that restaurant on the Platform page. It is asked only when the free assistant is unsure. It picks dishes and never writes the reply, so it cannot invent prices, discounts or allergy promises. Typed phone numbers and emails are removed first.
- About the offline assistant: It reads the live menu for each question, so changes need no training. Allergy answers come only from records a manager approved.
