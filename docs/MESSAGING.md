# Connecting WhatsApp and email

**Neither is connected. Nothing in TableLoop sends a real message today.** The practice inbox shows what would be sent. This page is the plan. Providers change their rules and prices, so check their own pages first.

## What you need to open (yourself)

**WhatsApp**

1. A Meta business account, with your business checked by Meta.
2. A phone number that is not used in the WhatsApp app.
3. Approval from Meta for every wording: one for the 6-digit code, and one for each reminder in each language. The texts are in *Admin → Messages*.
4. A payment method. Meta charges for messages, and codes and offers have different prices. Ask for the price for Pakistan.
5. A decision: one TableLoop number for all restaurants, or one number for each. One number is quicker to start. The name guests see is then yours, not the restaurant's.

**Email**

1. An email sending service.
2. Your domain confirmed there, with the SPF, DKIM and DMARC records they give you. Without these, emails land in spam.

Ask each provider two questions, because TableLoop relies on them to avoid sending twice: *Can I send my own ID with a message, so a repeat is ignored?* and *Can I look a message up by that ID?* If the answer is no, the adapter must handle unclear results another way.

## What has to be built

| Piece | Where |
|---|---|
| Sending codes | `src/server/delivery.ts` |
| Sending reminders, and looking one up | `src/server/messenger.ts`. Errors are already sorted into try again, stop, and unclear |
| Delivery news and STOP replies | An adapter in front of `POST /api/webhooks/messages`. Meta signs its reports with its own header |
| Keys | In `.env` on the server, never in the database or the code |
| Prices | *Admin → Messages* and the cost worksheet. The current numbers are guesses |

## Try it safely

1. Use the provider's test number and send only to your own phone.
2. Send a code, a reminder, and reply STOP. The guest must get nothing more.
3. Turn off the internet during a send. The message must not arrive twice.
4. Start with one restaurant and a low monthly limit.
