# Running TableLoop day to day

## Every day

Open the Platform page. It warns you when reminders have stopped or a restaurant has open alerts. *Payment due* marks restaurants whose trial or paid time is over. Nothing is switched off by itself.

## Subscriptions

- **Payment received:** *Record payment*, choose how many months. The time is added after the current period. It also ends a trial or a suspension.
- **No payment:** *Suspend* and choose how many days phone ordering and offers keep working. The owner sees the date. They can always sign in, see guests and download records.
- **Looking at a restaurant's screens:** *Support*, with a reason. You can look but not change anything. It ends by itself, and the owner sees your reason in *History*.

## Backups (real server)

Every night, and before every update:

```sh
pg_dump -U postgres -h 127.0.0.1 -Fc tableloop_live > /backups/tableloop-$(date +%F).dump
```

Copy the file to another place, because a backup on the same server is lost with the server. Keep 14 days. The file holds guest data, so protect it. Keep `DATA_KEY` separately.

**Practise restoring every month**, into a spare database:

```sh
createdb -U postgres -h 127.0.0.1 restore_check
pg_restore -U postgres -h 127.0.0.1 -d restore_check /backups/tableloop-2027-02-01.dump
psql -U postgres -h 127.0.0.1 -d restore_check -c "select count(*), max(created_at) from orders"
dropdb -U postgres -h 127.0.0.1 restore_check
```

On a new server, run `npm run setup:live` first, because it creates the database user `tableloop_app`. Then replace the empty database with the backup.

**Laptop demo:** close TableLoop and copy the folder `.data\pg`.

These commands have not been tried yet, because there is no real server. Try them before the first restaurant starts.

## When something is wrong

| What you see | What to do |
|---|---|
| Phones cannot open the demo | Same Wi-Fi? Restart TableLoop and print the codes again, because the address may have changed. Check that Windows allows Node.js on the network |
| `/api/health` does not answer 200 | Restart the website. If that fails, check that PostgreSQL runs and the disk is not full |
| `/api/health/worker` answers 503 | Restart `npm run worker`. Waiting reminders go out by themselves, and late ones that no longer help are dropped |
| *This request came from another site* | The web server must pass on the original `Host` header |
| A guest's invitation will not confirm | Both must be signed in under *Rewards* at the same table, the friend must be new, and neither may use another reward on that bill |
| A cashier sees *the total changed* | Someone ordered or changed a reward. Open the bill again and take the new amount |
| An owner forgot the password | There is no reset email yet. See below |
| The internet is down in the restaurant | Take orders by hand and use the POS. Nothing is queued. Enter late orders only if you want the points |

**Forgotten password.** Check by phone that it is really the owner. There is no screen for this yet, so a developer must set a new one in the database.

## Guest data requests

*Admin → Guests → Manage* downloads everything about one guest, or deletes them. Deleting removes the name, number, birthday, comments, notes, rewards and points. Paid bills stay without the name. Old backups still hold the guest until they are 14 days old.

Guests stop offers themselves under *Rewards*, by replying STOP, or with the link in an email.

**How long data is kept:** codes expire after 5 minutes and sign-ins after 7 days with a password, 12 hours with a PIN and 90 days for guest rewards, but old rows are not removed automatically yet. Agree on a time limit with your adviser before real use.
