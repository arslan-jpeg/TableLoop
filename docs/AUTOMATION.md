# Reminders and background jobs

`npm run demo` runs the worker beside the website. On a real server, run `npm run worker` as its own always-on process. Several copies may run together. Code: `src/server/worker.ts` (running), `campaigns.ts` (rules), `messenger.ts` (sending), `routes3.ts` (screens and provider reports).

**Nothing is really sent.** Only the practice inbox is connected. Outside demo databases, messages wait with "not connected".

| Job | What it does here | Runs once per |
|---|---|---|
| 01 Events | Turns `outbox_events` into `jobs`. Each event is saved in the same transaction as its change. | event |
| 02 Free starter reminder | Halfway to the deadline, 7 days for the standard 14. Skipped if the guest returned, used the reward, never paid, or has under an hour left. | reward |
| 03 Birthday | 7 days before at 10am. A dessert with a main course, valid until the birthday ends. Feb 29 is kept on Feb 28 in other years. | guest and year |
| 04 Feedback request | 2 hours after the visit, or the next morning. Skipped if answered, whatever the score. | visit |
| 05 Bring a friend | A day after the free starter is used, if the invitation is still unused. The wallet shows the invitation at once, without this message. | invitation |
| 06 Sending | Records the delivery, sends, then records the result. One channel only. | job |
| 07 Recovery | Uncertain sends, orders waiting over 10 minutes, rewards set aside for 6 hours. | |
| 08 Failures | One open alert per problem under *Admin → Messages*, with *Try again*. | problem |

The worker checks everything every 10 to 15 seconds, instead of keeping a separate timer for each job.

## Before every message

Checked again at the moment of sending: reminder switched on, still useful, the guest still agrees, allowed hours (10am to 6pm), a provider is connected, wording approved, 48 hours since the last message and at most 2 a week, and the monthly cost limit. If two messages are due, the one with the nearest deadline goes first. A delayed message states the real deadline, or is dropped.

## When sending goes wrong

- **Temporary error:** up to 5 tries with growing waits, or the wait the provider asks for.
- **Permanent error:** no repeat, one alert.
- **Provider declines:** skipped, no alert.
- **No clear answer:** the provider is asked whether it has the message. It is sent again only if the provider says it does not. After 3 unclear answers a person decides.

A real provider must support this: accept our delivery ID as its idempotency key, and look a message up by it. Check this when choosing one.

## Monitoring

`GET /api/health/worker` answers 200 while the worker runs and 503 after two minutes of silence. Point an outside monitor at it.

## Reports from a provider

`POST /api/webhooks/messages`, refused unless `WEBHOOK_SECRET` is set and the report is signed and under 5 minutes old. Headers: `x-tableloop-time` (seconds) and `x-tableloop-signature` (hex HMAC-SHA256 of `time.body`). Repeated IDs are ignored.

```json
{"businessId":"…","event":{"id":"cb_101","type":"message","channel":"whatsapp","from":"+923001234567","text":"STOP"}}
{"businessId":"…","event":{"id":"cb_102","type":"status","providerId":"…","status":"delivered"}}
```

This is our own format. Meta signs its reports differently, so a small adapter is needed when WhatsApp is connected.

## Saved event

```json
{"id":"…","type":"reward.issued","business_id":"…","subject_id":"…","occurred_at":"2026-06-01T08:00:00Z","schema_version":1}
```
