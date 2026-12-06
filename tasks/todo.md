# Task list: HouseSignal audit remediation

Plan and findings: [plan.md](plan.md). Finding IDs (C1, S1, P1, U1 …) refer to the tables there.

Standard verification for every task: `npm run check` (typecheck + unit tests). Tasks that add a migration also need the CI `database` job green (`supabase/tests/backend.sql`, `supabase/tests/concurrency.mjs`).

Before starting: commit or stash the current uncommitted store-preparation changes.

---

## Phase 1: Correctness

### - [x] Task 1: Block reporting while a card edit is pending (C1)
**Description:** Disable the report button for any card that has a pending `card.upsert` in the outbox, as already done for pending laundry, so a queued report can no longer be rejected for a stale revision.
**Acceptance criteria:**
- [x] Report is disabled, with an explanation, while an edit for that card is pending
- [x] Report re-enables once the edit is accepted or rejected
**Verification:** new case in `tests/ui-presentation.test.ts` or `tests/ui-components.test.ts`; `npm run check`
**Dependencies:** None
**Files:** `src/ui/Dashboard.tsx`, `src/ui/format.ts`, one UI test
**Scope:** S

### - [x] Task 2: Raise the revoked error only once (C2)
**Description:** Check `accessRevoked` before emitting `syncing`, and set the "Household access ended" error only on the transition into revoked, so a dismissed banner stays dismissed.
**Acceptance criteria:**
- [x] Repeated sync triggers after revocation emit no `syncing` status and no new error
- [x] The first revocation still shows the error once
**Verification:** new case in `tests/sync.test.ts`; `npm run check`
**Dependencies:** None
**Files:** `src/sync/coordinator.ts`, `App.tsx`, `tests/sync.test.ts`
**Scope:** S

### - [x] Task 3: Keep upload results when the queue fails mid-way (C3)
**Description:** Apply the results collected so far when an upload throws, so accepted operations leave the outbox instead of being re-sent every cycle.
**Acceptance criteria:**
- [x] With three queued operations and a failure on the second, the first is reconciled and not re-sent
- [x] The failing and later operations remain pending
**Verification:** new multi-operation failure case in `tests/sync.test.ts`; `npm run check`
**Dependencies:** None
**Files:** `src/sync/coordinator.ts`, `tests/sync.test.ts`
**Scope:** S

### - [x] Task 4: Close silent sync-status exits (C4)
**Description:** Make `applySnapshot` distinguish "fenced" from "stale cursor", report the stale case as an error, and reset status to idle when the account scope changes.
**Acceptance criteria:**
- [x] A stale cursor ends in an error status, never a stuck `syncing`
- [x] Switching account resets status so sign-in controls are not disabled by a leftover `offline` (implemented in `App.tsx`; no automated test until task 29)
**Verification:** new cases in `tests/sync.test.ts` and `tests/storage.test.ts`; `npm run check`
**Dependencies:** Task 2
**Files:** `src/storage/localStore.ts`, `src/sync/coordinator.ts`, `App.tsx`, tests
**Scope:** M

### - [x] Task 5: One error classifier with product copy (C5, U4)
**Description:** Route invite, export, remove, delete and `hs_current_household` calls through `remoteError`, and map error categories to calm product copy with a generic fallback so raw backend text never reaches the screen.
**Acceptance criteria:**
- [x] An expired session on any direct RPC sets the re-authentication state (wired in `App.tsx`; no automated test until task 29)
- [x] No PostgREST, Supabase or fetch message is shown verbatim
- [x] Transport failures and session failures show different copy
**Verification:** new cases in `tests/remote.test.ts`; `npm run check`
**Dependencies:** None
**Files:** `src/remote/supabaseRemote.ts`, `App.tsx`, `src/ui/AccessScreens.tsx`, `tests/remote.test.ts`
**Scope:** M

### Checkpoint: Correctness
- [x] `npm run check` passes
- [ ] Manual: offline edit then report; revoke access then dismiss the banner
- [ ] Review with the owner before phase 2

---

## Phase 2: Security hardening

### - [x] Task 6: Bound authenticated writes (S1)
**Description:** In a new migration, reject operations whose payload exceeds a small size limit, cap cards and activities per household, throttle operations per actor, and prune old receipts.
**Acceptance criteria:**
- [x] An oversized operation is rejected without storing its payload
- [x] Exceeding the card cap or the per-actor rate returns a clear rejection reason
- [x] Receipts are bounded: changed from pruning to storing a fixed-size hash, because pruning would break idempotent retries (see `docs/CONTRACT.md`)
**Verification:** new assertions in `supabase/tests/backend.sql`; CI `database` job
**Dependencies:** Retention decision (open question)
**Files:** new `supabase/migrations/*.sql`, `supabase/tests/backend.sql`, `docs/CONTRACT.md`
**Scope:** M

### - [x] Task 7: Scope the card upsert conflict to its household (S4)
**Description:** Add a household predicate to the `on conflict (id) do update` clause and raise when no row is affected.
**Acceptance criteria:**
- [x] An upsert using another household's card ID changes nothing and is rejected
- [ ] The rejection does not reveal whether the ID exists elsewhere (not met: card IDs are globally unique, so "unavailable" still implies the ID is taken; fixing it needs a composite primary key)
**Verification:** new assertion in `supabase/tests/backend.sql`; CI `database` job
**Dependencies:** Task 6 (migration order)
**Files:** new `supabase/migrations/*.sql`, `supabase/tests/backend.sql`
**Scope:** S

### - [ ] Task 8: Harden email-code sign-in settings (S2)
**Description:** Lengthen the code, shorten its lifetime, and add explicit rate limits and a session timebox in `supabase/config.toml`; then apply the same settings to the hosted project by hand and record them.
**Acceptance criteria:**
- [x] `config.toml` sets code length, expiry, `[auth.rate_limit]` and session limits
- [x] The code-entry UI accepts the new code length
- [ ] Hosted settings are recorded in `docs/VERIFICATION.md` (target values and a table are recorded; the owner still has to apply them in the hosted dashboard and confirm)
**Verification:** `tests/auth.test.ts`; `npm run check`; owner confirms hosted dashboard values
**Dependencies:** Owner access to the hosted project
**Files:** `supabase/config.toml`, `src/ui/AccessScreens.tsx`, `docs/VERIFICATION.md`
**Scope:** S

### - [x] Task 9: Tighten account deletion (S5)
**Description:** Require a recent sign-in before deletion, purge `private.deleting_accounts` markers after the token lifetime, and add a `deno.lock` for the edge function.
**Acceptance criteria:**
- [x] A token older than the chosen window is refused with a re-authentication prompt (window: 10 minutes since the session's email-code sign-in; the `App.tsx` prompt wiring has no automated test until task 29)
- [x] Deletion markers are removed 24 hours after the last attempt (longer than the one-hour token lifetime on purpose, so a marker never ends before a token it guards against)
- [x] The function's dependency is integrity-locked (`deno.lock` passes a frozen check in Deno 2.5.6; not yet deployed with the lockfile)
**Verification:** `tests/account-deletion.test.ts`; `supabase/tests/backend.sql`; `npm run check`
**Dependencies:** Friction decision (open question)
**Files:** `supabase/functions/delete-account/handler.ts`, new migration, `deno.lock`, `tests/account-deletion.test.ts`
**Scope:** M

### - [ ] Task 10: Scrub local data properly (S6)
**Description:** Checkpoint and truncate the WAL after clearing local data, exclude the database from iOS backup, and delete stale export files at launch.
**Acceptance criteria:**
- [x] Sign-out runs a truncating WAL checkpoint after the wipe (also leaving, ended access, account switch, and at launch; best effort, so a busy database never fails the wipe)
- [x] Leftover `house-signal-export-*` files are removed on launch (the `App.tsx` launch call has no automated test until task 29)
- [ ] iOS backup exclusion is set and confirmed on a device (not done: it needs native code, such as a config plugin that sets `NSURLIsExcludedFromBackupKey`; moving the database to the cache folder would let iOS delete queued reports. Android already has `allowBackup: false`)
**Verification:** `tests/sign-out.test.ts`, `tests/storage.test.ts`; `npm run check`; device check for backup flag
**Dependencies:** None
**Files:** `src/storage/expoDatabase.ts`, `src/auth/signOut.ts`, `App.tsx`, tests
**Scope:** M

### - [x] Task 11: Complete the privacy declarations (S7)
**Description:** Add the Name data type to the iOS privacy manifest and document what is retained after a member leaves.
**Acceptance criteria:**
- [x] `NSPrivacyCollectedDataTypes` includes Name
- [x] Retention of receipts and of a departed member's history is written down (`README.md` describes current behaviour; it is not a reviewed privacy policy)
**Verification:** `npm run check`; `npx expo config --type prebuild` shows the entry
**Dependencies:** Retention decision (open question)
**Files:** `app.config.ts`, `README.md`
**Scope:** XS

### - [x] Task 12: Add dependency and secret checks to CI (S8)
**Description:** Apply the non-breaking fix for the four moderate `glob`/`minimatch` advisories, add an `npm audit` step and a secret scan to the workflow, and pin the Postgres image by digest.
**Acceptance criteria:**
- [x] `npm audit` reports no moderate or higher findings, or each remaining one has a written deferral (four moderate findings deferred in `docs/VERIFICATION.md`; the fix was tried and reverted)
- [x] CI fails on a new high or critical advisory and on a committed secret
- [x] Postgres service image is pinned by digest
**Verification:** `npm audit`; `npm run check`; CI run green
**Dependencies:** None
**Files:** `package-lock.json`, `.github/workflows/verify.yml`
**Scope:** S

### - [ ] Task 13: Replace debug-signed Android installs (S3)
**Description:** Owner task: complete the owner-key replacement described in `docs/DELIVERY.md` so no phone runs a build signed with the public Expo debug certificate.
**Acceptance criteria:**
- [ ] Every Android install is signed with the owner key
- [ ] The result is recorded in `docs/VERIFICATION.md`
**Verification:** `scripts/delivery/android.ps1` certificate check passes on the installed build
**Dependencies:** Owner keystore; move to the front if the app is already in household use
**Files:** `docs/VERIFICATION.md`
**Scope:** XS (manual)

### Checkpoint: Security
- [x] `npm run check` and the CI `database` job pass
- [x] `npm audit` clean or deferrals documented (four moderate findings deferred in `docs/VERIFICATION.md`; `terser` and `node-forge` updated on 2026-12-06)
- [ ] Hosted auth settings confirmed by the owner

---

## Phase 3: Performance

### - [x] Task 14: Let the server answer "unchanged" (P1, P5)
**Description:** In a new migration, make `hs_snapshot` return a small unchanged result when `p_cursor` equals the household revision, and take a shared lock instead of `FOR UPDATE` on the read path.
**Acceptance criteria:**
- [x] A call with the current cursor returns no cards or activities (only when the caller passes `p_unchanged_ok`, because installed builds already send their cursor and expect a full snapshot)
- [x] A call with an older cursor still returns a full, correct snapshot
- [ ] Concurrent reads do not block a partner's write (partly met: reads no longer block each other, but a write still waits for a read in progress. Removing the lock entirely would break the existing rule, tested in `concurrency.mjs`, that a read never skips a write in progress)
**Verification:** `supabase/tests/backend.sql`, `supabase/tests/concurrency.mjs`; CI `database` job
**Dependencies:** Tasks 6, 7 (migration order)
**Files:** new `supabase/migrations/*.sql`, `supabase/tests/backend.sql`, `docs/CONTRACT.md`
**Scope:** M

### - [x] Task 15: Skip local work when nothing changed (P1)
**Description:** Teach the remote, store and coordinator to handle the unchanged result: no blob rewrite, no `onChange`, and read the outbox without parsing the snapshot.
**Acceptance criteria:**
- [x] An idle sync performs no snapshot write and fires no `onChange` (the "last synced" time on Home therefore shows when the copy last changed, not the last idle check)
- [x] A full snapshot from an older server is still applied correctly (a server without the flag answers PGRST202; the client then asks the old way for the rest of the session. Not yet observed against a live PostgREST)
**Verification:** `tests/sync.test.ts`, `tests/storage.test.ts`, `tests/remote.test.ts`; `npm run check`
**Dependencies:** Task 14
**Files:** `src/remote/supabaseRemote.ts`, `src/storage/localStore.ts`, `src/sync/coordinator.ts`, tests
**Scope:** M

### - [x] Task 16: Ignore the app's own Realtime echo (P2)
**Description:** Skip the Realtime-triggered sync when the local cursor is already at or past the event's revision.
**Acceptance criteria:**
- [x] One report tap produces at most two snapshot calls (shown in `tests/sync-signal.test.ts` with a fake service; not yet counted on a device with a fetch wrapper)
- [x] A partner's change still triggers a sync
**Verification:** `tests/sync.test.ts`; count `hs_snapshot` calls per tap with a fetch wrapper [measure]
**Dependencies:** Task 15
**Files:** `App.tsx`, `src/sync/coordinator.ts`, `tests/sync.test.ts`
**Scope:** S

### - [x] Task 17: Make dashboard render cost independent of history size (P3)
**Description:** Build a per-card index of activities once per snapshot, memoize the dashboard, and stop rendering Home while another tab is active.
**Acceptance criteria:**
- [x] Per-card state comes from one pass over activities per snapshot (two linear passes, so withdrawals filed under another card still reach their target)
- [x] Typing in the editor does not re-render the dashboard (shown in the test harness; not yet measured with React Profiler on a device)
- [x] Displayed card state is unchanged
**Verification:** `tests/ui-presentation.test.ts`; `npm run check`; React Profiler with 10 cards and 5k activities [measure]
**Dependencies:** None
**Files:** `src/ui/Dashboard.tsx`, `src/ui/format.ts`, `src/ui/HouseSignalView.tsx`
**Scope:** M

### - [x] Task 18: Cut SecureStore calls at startup (P4)
**Description:** Skip writes when the stored value is unchanged, move the household-key write after first paint, and cache the assembled session in memory.
**Acceptance criteria:**
- [x] A relaunch with no changes performs no SecureStore writes before first content (shown on the storage layer in `tests/auth.test.ts`; the `App.tsx` launch sequence itself has no test until task 29, and time to first content is not measured on a device)
- [x] Journal recovery behavior is unchanged (existing recovery tests pass unedited; a pending journal still forces the full write)
**Verification:** `tests/auth.test.ts`; `npm run check`; time to first content on a low-end Android device [measure]
**Dependencies:** None
**Files:** `src/auth/secureStorage.ts`, `App.tsx`, `tests/auth.test.ts`
**Scope:** S

### Checkpoint: Performance
- [x] `npm run check` and the CI `database` job pass
- [ ] Before and after numbers recorded for tasks 16, 17 and 18 (not measured: each needs a device or a profiler)

---

## Phase 4: UX and accessibility

### - [x] Task 19: Show feedback where the user is looking (U1, U8)
**Description:** Pin the error and notice banner outside the scroll content, or render errors beside the triggering control, and suppress repeats of the same sync error after dismissal.
**Acceptance criteria:**
- [x] A failed action far down the page shows visible feedback without scrolling (the banner floats over the bottom of the screen, outside every scroll view; not looked at on a device)
- [x] Showing or dismissing feedback does not move the report buttons (the banner is out of layout flow; it can cover the lowest controls until dismissed)
- [x] A dismissed sync error does not return while the cause is unchanged (rule tested in `tests/sync-signal.test.ts`; its wiring in `App.tsx` has no test until task 29)
**Verification:** `tests/ui-components.test.ts`; `npm run check`; device check on a long board
**Dependencies:** Tasks 2, 5
**Files:** `src/ui/HouseSignalView.tsx`, `src/ui/components.tsx`, `App.tsx`
**Scope:** M

### - [x] Task 20: Move screen-reader focus on navigation (U2, U6)
**Description:** Focus the new screen's header on each route change, restore focus on return, add `onAccessibilityEscape`, and handle Android back on the code-entry step.
**Acceptance criteria:**
- [x] Opening history or the editor focuses its title (every screen change does; leaving a history returns focus to that card; shown with test doubles, not with VoiceOver or TalkBack)
- [x] The VoiceOver escape gesture goes back or closes the dialog (handlers are wired and tested; the gesture itself was not performed on a device)
- [x] Android back from the code-entry step returns to email entry (tested with a back-handler double, not on a device)
**Verification:** `tests/ui-navigation.test.ts`; `npm run check`; VoiceOver and TalkBack pass [device]
**Dependencies:** None
**Files:** `src/ui/HouseSignalView.tsx`, `src/ui/AccessScreens.tsx`, `src/ui/components.tsx`, `src/ui/navigation.ts`
**Scope:** M

### - [x] Task 21: Make status announcements reliable on Android (U7)
**Description:** Keep live-region containers mounted and change their text, or announce explicitly on Android, and announce Explore template results.
**Acceptance criteria:**
- [x] Field errors, dialog errors and the invitation result are announced by TalkBack (announced explicitly on both platforms; shown with test doubles, not with TalkBack)
- [x] Explore search results are announced on both platforms (test doubles only)
**Verification:** `npm run check`; TalkBack and VoiceOver pass [device]
**Dependencies:** Task 19
**Files:** `src/ui/components.tsx`, `src/ui/HouseholdSettings.tsx`, `src/ui/Explore.tsx`
**Scope:** S

### - [x] Task 22: Keep tab labels whole at large text (U3)
**Description:** Raise the stacked-navigation threshold and give tab text a line height so "Household" never breaks mid-word.
**Acceptance criteria:**
- [x] No tab label breaks mid-word from 1.0× to the largest accessibility size on a 390 pt screen (from an estimated label width of 76 pt at 1.0×; not measured on a device)
**Verification:** `tests/ui-components.test.ts`; `npm run check`; device check at 1.4×, 1.6×, 2.0× [device]
**Dependencies:** None
**Files:** `src/ui/HouseSignalView.tsx`, `src/ui/components.tsx`
**Scope:** S

### - [x] Task 23: Make card history discoverable (U5)
**Description:** Add a visible "History" label to the card's history control, or make the card heading row open history.
**Acceptance criteria:**
- [x] The route to history and editing has visible text ("History" beside the icon)
- [x] Touch target stays at least 48 pt
**Verification:** `tests/ui-components.test.ts`; `npm run check`
**Dependencies:** Task 17
**Files:** `src/ui/Dashboard.tsx`
**Scope:** S

### - [x] Task 24: Finish the keyboard flow (U9)
**Description:** Chain fields with next and submit keys in setup, card editor and Explore, set `keyboardDismissMode` on scroll views, add name autofill props, and stop `Field` reading its label and hint twice.
**Acceptance criteria:**
- [x] Each form can be completed and submitted from the keyboard (test doubles; the iOS number pad has no return key, so the interval field still needs the Review button there)
- [x] A screen reader reads each field's label and hint once (visible copies hidden; not tried with a screen reader)
**Verification:** `tests/ui-editor.test.ts`; `npm run check`; device check [device]
**Dependencies:** None
**Files:** `src/ui/AccessScreens.tsx`, `src/ui/CardEditor.tsx`, `src/ui/Explore.tsx`, `src/ui/components.tsx`
**Scope:** M

### - [x] Task 25: Design-token and platform polish pass (U10, U11)
**Description:** Add spacing, radius and type tokens matching `DESIGN.md`, bring off-spec panels onto them, unify the avatar, add Android ripple and refresh colors, fix the modal status bar, add a copy button for the invitation code, remove the duplicate "Check your email", and group presets apart from custom card types in Explore.
**Acceptance criteria:**
- [x] Panels use shared tokens; no hard-coded color outside the theme (a test scans `src/ui` for colors and corner radii outside the tokens; other paddings and gaps still use numbers)
- [x] One avatar component; `localSoft` used only for local-only state
- [x] Listed platform and copy items are fixed (test doubles only; the copy button adds `expo-clipboard`, which needs a new native build; nothing tried on a device)
**Verification:** `npm run check`; visual pass on iOS and Android [device]
**Dependencies:** Tasks 19–24
**Files:** `src/ui/components.tsx`, `src/ui/Dashboard.tsx`, `src/ui/HouseholdSettings.tsx`, `src/ui/AccessScreens.tsx`, `src/ui/Explore.tsx`
**Scope:** M (split by screen if it grows)

### Checkpoint: UX and accessibility
- [x] `npm run check` passes
- [ ] iOS and Android device pass with VoiceOver, TalkBack and large text
- [ ] Review with the owner before phase 5

---

## Phase 5: Structure and tests

### - [ ] Task 26: Use one copy of each domain rule (C7)
**Description:** Make the UI call `canCorrect` and `orderHistory` from `src/domain/rules.ts`, merge the two template catalogs, and list unused code for removal.
**Acceptance criteria:**
- [x] No rule is implemented in both `src/domain` and `src/ui` (history order, which reports count, which attempts are open and what can be withdrawn now come from `rules.ts`; the editor's field messages still repeat the limits in `validateCardConfig`)
- [x] One template catalog (`templateConfigs` in `src/domain/templates.ts`; the chooser adds only wording)
- [ ] Dead-code list reviewed by the owner before anything is deleted (list below; nothing deleted)

**Unused code found (no reference in `src` or `App.tsx`):**
- `historyPage` in `src/domain/rules.ts` (used only by `tests/domain.test.ts`)
- `LocalStore.clear()` in `src/storage/localStore.ts` (no caller since task 30; production wipes with `clearAllLocalData`)
- `Section` component and `styles.section` in `src/ui/components.tsx`
- Shared styles `brand`, `counter`, `divider`, `spread`, `row`, `error` in `src/ui/components.tsx`
- Icons `people`, `back`, `check`, `warning`, `sync`, `edit` in `iconSources`, with their `.png` and `.svg` files in `assets/design` (`household` reuses `people.png`, so that file stays)
**Verification:** `tests/domain.test.ts`, `tests/ui-presentation.test.ts`; `npm run check`
**Dependencies:** Task 17
**Files:** `src/ui/CardHistory.tsx`, `src/ui/format.ts`, `src/ui/editorState.ts`, `src/domain/templates.ts`, `src/domain/rules.ts`
**Scope:** M

### - [x] Task 27: Parse instead of cast at boundaries (C10)
**Description:** Replace `as Snapshot`, `as Operation` and `data as T` casts with validating parsers at the network and SQLite boundaries.
**Acceptance criteria:**
- [x] A malformed snapshot or stored row produces a handled error, not a later crash (a damaged saved snapshot is dropped and fetched again; an unreadable queued change is marked rejected and not shown)
- [x] No unchecked cast remains on remote or stored data (parsers in `src/domain/parse.ts`; the `App.tsx` call sites have no test until task 29)
**Verification:** new cases in `tests/remote.test.ts`, `tests/storage.test.ts`; `npm run check`
**Dependencies:** Task 15
**Files:** `src/remote/supabaseRemote.ts`, `src/storage/localStore.ts`, `App.tsx`, tests
**Scope:** M

### - [x] Task 28: Extract session orchestration from `App.tsx` (C8)
**Description:** Move auth bootstrap, epoch fencing, and store and coordinator lifecycle into a `useHouseholdSession` hook with an action factory, with no behavior change.
**Acceptance criteria:**
- [x] `App.tsx` only composes the hook and the view (13 lines)
- [x] No line in the new module exceeds a readable width; no file exceeds 500 lines (longest line 130; 250 and 210 lines)
- [x] Existing tests pass unchanged (182; an independent line-by-line comparison found no behavior difference; an Android bundle exports; not run on a device)
**Verification:** `npm run check`; smoke run on a device
**Dependencies:** Tasks 1–5, 16, 18, 19
**Files:** `App.tsx`, new `src/session/useHouseholdSession.ts`, new `src/session/actions.ts`
**Scope:** M

### - [x] Task 29: Test the session orchestration (C8, C9)
**Description:** Add tests for `attachHousehold`, the user-switch wipe, `forgetHousehold`, and the choice of `expectedRevision` and `cycleId`.
**Acceptance criteria:**
- [x] Each listed flow has a test, including a stale-epoch case
- [x] Inverting a fencing condition makes a test fail
**Result:** seven tests run the real hook, store, coordinator and remote client over an in-memory database and a scripted service. Of 18 single mutations, 10 are caught. The other 8 are layered or redundant guards: removing the launch guards together, the attach guards together, or both epoch bumps together is caught; `isCurrent`, the refresh guard and the epoch bump in `forgetHousehold` stay uncaught because `coordinator.stop()` already covers the same cases.
**Verification:** `npm run check`; one manual mutation check
**Dependencies:** Task 28
**Files:** new `tests/session.test.ts`, `tests/ui-harness.ts`
**Scope:** M

### - [x] Task 30: Fill the remaining test gaps (C9)
**Description:** Add coordinator cases (revoked thrown from `apply`, mismatched acknowledgement ID), remote invalid-response branches, and domain boundary tests (80/40/8760, invalid UUID, −60 s skew, exact freshness threshold); retarget the `store.clear()` test at `clearAllLocalData`.
**Acceptance criteria:**
- [x] Each listed case has a test
- [x] No test exercises a path production never calls
**Result:** the coordinator cases are in a new `tests/sync-uploads.test.ts` because `tests/sync.test.ts` is at 483 lines. All 27 mutations of the rules, the coordinator and the remote client are caught. Both tests that called `store.clear()` now call `clearAllLocalData`; `LocalStore.clear()` has no caller left and joins the unused-code list under task 26 for the owner's review. One exception to the second criterion remains: `tests/domain.test.ts` still calls `historyPage`, which is on the same list.
**Verification:** `npm run check`
**Dependencies:** Tasks 3, 4
**Files:** `tests/sync.test.ts`, `tests/remote.test.ts`, `tests/domain.test.ts`
**Scope:** M

### Checkpoint: Complete
- [x] `npm run check` and the CI `database` job pass (194 tests on `3246cde`)
- [ ] All acceptance criteria met (not met: the unchecked criteria under tasks 7, 8, 10, 13, 14 and 26, and the device and owner items in the checkpoints above)
- [x] `docs/VERIFICATION.md` updated with what was and was not verified on device (nothing was verified on a device)
