# HouseSignal backend

This directory is source and local verification tooling. It does not create a hosted project or deploy anything automatically.

## Local validation

GitHub Actions runs the same SQL and concurrent-connection suites in an isolated PostgreSQL 17 service, without adding npm database-test dependencies. The small Auth bootstrap covers database authorization, not hosted Auth token validation or Realtime delivery.

With Docker running and the Supabase CLI installed:

```powershell
supabase start
supabase db reset
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/tests/backend.sql
$env:HOUSE_SIGNAL_TEST_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
node supabase/tests/concurrency.mjs
```

The SQL tests create synthetic users, exercise the actual RPCs and table permissions, then roll back. Only run migrations and tests against a disposable development database. `backend.sql` deliberately does not use real accounts or household data.

For a fresh bare PostgreSQL cluster, run `supabase/tests/bootstrap.sql` before the migration. It supplies a minimal Auth schema and database roles solely for local permission tests. Never apply that bootstrap to a hosted project. It does not emulate Auth token validation or Realtime, which still require their own live tests.

The suite covers direct-table/RPC authorization, guessed identifiers, server attribution, append-only corrections, receipt replay and payload mismatch, preserved distinct reports, laundry transition races represented by stale revisions, reverse-order undo, explicit conflict dismissal, invitation consumption/expiry/revocation/throttling, removal, export, deletion and stale cursor fallback. Actual concurrent connections need the separate concurrency runner, and hosted Realtime requires live environment verification.

## Hosted configuration

After selecting and provisioning a Supabase project, apply the migration using the Supabase CLI migration workflow and deploy `delete-account`. Store the project URL and publishable key in the app environment; never put the service-role key in the app or Git. The Edge runtime provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` server-side.

Email OTP sign-in needs Supabase Auth email delivery configured. Set the email confirmation/magic-link templates to display `{{ .Token }}` so the mobile code-entry flow can be used. The app does not require a password or a browser redirect to recover access. Configure provider email limits and SMTP for the intended private household; local development uses the local mail inbox.

`verify_jwt = false` on `delete-account` is intentional: the handler checks the bearer token with `admin.auth.getUser(token)` before deriving the account ID. It never accepts a caller-supplied account ID. The admin key is used only on the server. Owners must delete their household first. A removed/member account's contributions remain in shared history with anonymous attribution. An account whose Auth deletion fails after cleanup is denied further shared access and may retry the same function to finish deletion.

## Policies and retention

- One household per user, one owner and at most one other adult. Only the owner issues/revokes invitations and removes the other member; a member can leave. Either adult records, corrects and exports.
- Invitation codes contain 256 random bits, are stored only as SHA-256 hashes, expire after 24 hours and are consumed once. Creating a replacement revokes prior open invitations. Issuing is limited to 5 per household/hour; redemption attempts to 10 per account/hour. Unsuccessful redemption returns null so its attempt counter commits.
- Every operation is authorized from live database membership before looking up its receipt. A receipt belongs to its original actor and exact JSON payload. Receipts survive account anonymization and last for the household lifetime.
- Writes and snapshots lock the household row. Revision allocation and commit order cannot race ahead of the returned snapshot. Realtime publishes only the household revision row; subscribers must be current members. No event stream is used as durable history.
- Snapshot RPCs always return the entire current authorized dataset, regardless of cursor age. The mobile store replaces accepted data atomically. Deletion therefore cannot be undone by a stale incremental cursor. Revoked users cannot pull or upload; a removed phone may retain an offline copy until reconnect.
- Household deletion cascades through records, members, cards, invites and receipts. Account deletion anonymizes attribution and removes membership, then deletes the Auth account. A minimal internal account-deletion marker prevents token replay during retryable admin deletion failures. Provider backups/retention are governed by the selected service plan and cannot be erased from the phone.
- Laundry reports carry cycle identity and the expected card revision. Invalid/stale transitions remain conflict activities until someone dismisses them and deliberately records an appropriate transition. Laundry corrections must undo the latest effective transition first.
- Activity names and labels are immutable snapshots of the card and action reported. Editing a card cannot relabel past history. Event/last-done reports captured before a configuration edit are rejected on reconnect using the captured revision, name and label; distinct reports against unchanged configuration remain separate accepted events. Any legacy records predating migration 002 explicitly say their original name/label is unavailable rather than guessing it from the current card.
