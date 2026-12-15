# How TableLoop fits together

```mermaid
flowchart LR
  guest["Guest phone"] --> web
  staff["Kitchen, cashier, owner"] --> web
  operator["Platform operator"] --> web
  web["Website and API (Next.js)"] --> db[("PostgreSQL")]
  web -. "optional, off" .-> ai["Anthropic"]
  db --> worker["Reminder worker"]
  worker --> inbox["Practice inbox"]
  worker -. "not built yet" .-> msg["WhatsApp and email providers"]
```

| Folder | Holds |
|---|---|
| `src/app` | Screens |
| `src/server` | Business rules. `routes*.ts` check who is asking, then call the rules |
| `src/lib` | Money, language, CSV and cost rules shared by screens and server |
| `db/migrations` | Database structure. Never edit a file that has already run; add a new one |

The API is listed in `docs/openapi.json`. Run `npm run openapi` after adding a route. A test fails if you forget. It lists each address, who may use it and what it does. It does not describe every field; the checks in `src/server/routes*.ts` do.

## Rules that must stay true

1. **Restaurants never see each other.** Work for a restaurant runs in `tenantTx`, as the limited user `tableloop_app`. Row policies hide other restaurants even if a query forgets to filter. `adminTx` is only for sign-in, opening a link, the platform pages and the worker's list of restaurants. Every new table needs a policy.
2. **Money is whole paisa.** Bills always add up exactly. The database refuses to bill the same item twice.
3. **The server decides.** Prices, discounts and totals from a browser are only compared, never trusted.
4. **One row lock order:** table session, then guests, then rewards, invitations and bills. A different order can make two payments wait for each other forever.
5. **A saved change and its event are saved together** (`outbox_events`), so a crash cannot lose a reminder.
6. **Allergy facts come from approved records only.**

## Bring a friend

```mermaid
stateDiagram-v2
  [*] --> open: guest uses the free starter
  open --> accepted: a new guest accepts at the table
  accepted --> converted: staff confirm, both mains are paid
  converted --> refunded: the bill is refunded
  open --> revoked: the bill that earned it is refunded
  open --> [*]: 30 days pass
```

The database allows one invitation per used starter and one invitation per new guest, so pressing twice or from two phones cannot pay out twice.

## Reports

`src/server/reports.ts` reads real bills and visits each time. Dates follow the restaurant's time zone. A refund lowers sales on the day of the refund. The three percentages count only people whose time is over: 14 days for returning, and the offer's own last day for starters and friends.
