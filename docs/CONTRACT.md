# Implementation contract

Shared DTOs live in `src/domain/types.ts`. All wire JSON uses those camelCase names. UUID identifiers are created on the device using expo-crypto. SQL accepts operation JSON as `p_operation`, derives identity from auth.uid(), and never accepts actor fields. Server time and client event time stay separate. Accepted order uses household revision; eventAt is a label, never the synchronization cursor.

RPC API (all require an authenticated user):

- `hs_current_household()` returns household UUID or null.
- `hs_create_household(p_name text, p_display_name text)` returns household UUID.
- `hs_create_invite(p_household_id uuid)` returns Invitation (24 hour lifetime).
- `hs_revoke_invites(p_household_id uuid)` returns void.
- `hs_accept_invite(p_token text, p_display_name text)` returns household UUID.
- `hs_apply_operation(p_operation jsonb)` returns OperationResult.
- `hs_snapshot(p_household_id uuid, p_cursor bigint default 0, p_unchanged_ok boolean default false)` returns Snapshot, or `{ unchanged: true, cursor, serverTime }` when `p_unchanged_ok` is true and `p_cursor` equals the household revision. Callers that do not opt in, including installed builds, always get a full snapshot. Reads take a shared household lock: they wait for a write in progress and never for each other. Otherwise it returns a complete authorized snapshot under that lock, making expired cursors and deletion safe without retained delta logs.
- `hs_remove_member(p_household_id uuid, p_member_id uuid)` returns void. Owner may remove the second member; member may remove self. Sole owner must delete household instead of leaving it ownerless.
- `hs_delete_household(p_household_id uuid)` returns void, owner only.
- `hs_export(p_household_id uuid)` returns Snapshot, without operation receipts or invitation secrets.
- Edge function `delete-account`, authenticated POST, erases user through Auth admin after invoking a service-only cleanup RPC. It requires an email-code sign-in on the same session within the last 10 minutes; otherwise it answers 401 with code `reauthentication_required`, deletes nothing, and the app asks for a fresh code. An owner must delete the household first. The marker that blocks a deleting account is removed 24 hours after the last attempt. Member activity attribution becomes 'Deleted member' and actorId null; report facts and correction references remain shared.

The Realtime signal is `public.households` filtered by id; RLS checks live membership. It contains no record content. Reconnect/foreground/periodic pull rechecks membership even when no signal arrives. Authorization loss uses code `42501`; invalid session is surfaced distinctly from transport failures.

Cards support creation and editing. kind and preset cannot change after creation. expectedRevision enforces concurrent edit checks. Freshness 1..8760 hours or null. Names and labels are trimmed, bounded to 80 and 40 characters. No comments or manual time controls.

Every report payload captures the displayed cardName, actionLabel and current card revision when the user taps. The server checks the submitted name and label against the card, and event/last-done reports also require an unchanged revision. A card edited while a phone was offline therefore rejects the stale queued report visibly instead of relabeling its meaning. Distinct event/last-done reports against the same configuration remain accepted because they do not advance the card revision. Every activity snapshots cardName and actionLabel immutably; corrections/dismissals copy the target's metadata. Snapshots/exports include those original names, and UI history must never substitute the card's current name or label. Laundry revision conflicts remain preserved transition attempts as before, provided their submitted name and label still match.

Reports on event/last_done cards use action done, cycleId null. Laundry uses started -> finished -> removed; started after idle/removed creates a new UUID cycle. Every transition requires current card revision and correct cycle. Incompatible reports are retained as conflict activities and receipts without changing the lifecycle. resolve appends dismissed referencing a conflict. User can then deliberately submit a new report against the current lifecycle. correct appends corrected referencing an accepted report; event reports can be undone individually, laundry only in reverse accepted order so undo cannot invalidate dependent transitions. Corrections themselves cannot be corrected. Both members can correct shared reports.

Retries retain IDs and a SHA-256 of the payload forever within household lifetime; receipts are never pruned, because removing one would let a retried operation be evaluated a second time. Receipts are checked after live membership, serialized by household lock. Different payload with same ID is rejected; distinct IDs remain distinct. Conflict writes also advance household revision. Snapshot, receipts, accepted records and cursor are transactionally consistent.

Writes are bounded. An operation larger than 4 kB, or more than 1000 operations from one account within an hour, fails the request with a 22023 error and stores nothing; the operation stays queued and is retried. A household holds at most 50 cards and 100000 history entries; a new card or report beyond that is a durable rejection with its reason. A new card whose ID exists in another household is rejected as unavailable and never overwrites it.

Local data is scoped to user ID and household. SQLite stores a snapshot plus an outbox; a pending report is the outbox record itself, written atomically. Local acknowledgement means queued, never shared acceptance. Apply snapshot plus cursor and successful acknowledgement cleanup in one transaction. Sign-out removes local data and session; revocation removes shared snapshot and marks queued actions rejected. An offline cached copy cannot be remotely erased before reconnect. OS sandbox/file encryption is the baseline; no promise of protection on an unlocked/rooted device. Backups are disabled on Android.

Use email OTP (code verification, no password recovery requirement), SecureStore chunked storage, no embedded administrative keys. Curated keyword template suggestions remain local and only produce CardConfig proposals after explicit confirmation. No hosted project provisioning, paid builds or distribution changes occur without supplied environment/access.
