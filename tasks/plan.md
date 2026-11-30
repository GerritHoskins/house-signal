# Implementation Plan: HouseSignal audit remediation

Source: full audit run on 2026-11-30 against branch `codex/implementation` at `4916ac7` plus the uncommitted working tree (`app.config.ts`, `eas.json`, `package.json`, `package-lock.json`, `assets/app/`).
Task list: [todo.md](todo.md).

## Overview

A four-part audit (code quality, security, performance, UI/UX and accessibility) found no critical defects. Typecheck is clean and 112/112 unit tests pass. This plan turns the findings into 30 ordered tasks in five phases: correctness first, then security hardening, sync and render performance, UX and accessibility, and finally structural debt.

## Audit method and limits

- Static, source-level audit. Nothing was run on a device, against a live Supabase project, or under a profiler.
- Database tests (`supabase/tests/*`) were read, not executed locally; they run in the CI `database` job.
- Hosted Supabase settings, EAS credentials, and whether pinned GitHub Action SHAs match their tags were not verified.
- Findings marked **[device]** need on-device confirmation; performance findings marked **[measure]** need a measurement before and after.

## Findings summary

### Code quality (0 critical, 2 required)

| # | Severity | Finding | Where | Task |
|---|---|---|---|---|
| C1 | Required | A report made after a pending edit on the same card is always rejected by the server and cannot be retried | `App.tsx:281`, `src/ui/Dashboard.tsx:99,115` | 1 |
| C2 | Required | Revoked state re-raises its error banner on every sync trigger (every 30 s) | `src/sync/coordinator.ts:49-51`, `App.tsx:83,173` | 2 |
| C3 | Optional | Upload results are lost if the queue fails mid-way; earlier accepted operations stay "pending" and are re-sent | `src/sync/coordinator.ts:57-66` | 3 |
| C4 | Optional | Sync status has silent exits and is not reset on account switch | `coordinator.ts:53,66`, `localStore.ts:129`, `App.tsx:129-139` | 4 |
| C5 | Optional | Direct RPCs bypass the error classifier and show raw backend text; expired sessions are not detected there | `App.tsx:154-155,192-197` | 5 |
| C6 | Optional | Any `42501` is treated as revocation and wipes local data | `src/remote/supabaseRemote.ts:5-11` | Open question |
| C7 | Optional | Domain rules duplicated in the UI; tested copies unused; two template catalogs; dead code | `CardHistory.tsx:55`, `format.ts:116-118`, `editorState.ts:12` | 26 |
| C8 | Optional | `App.tsx` is one 20 KB component with untested orchestration | `App.tsx` | 28, 29 |
| C9 | Gap | Coordinator, remote and domain boundary cases untested | `tests/` | 30 |
| C10 | Nit | Unvalidated casts at storage and network boundaries | `supabaseRemote.ts:46`, `localStore.ts:92,95`, `App.tsx:196` | 27 |

### Security (0 critical, 0 high, 3 medium)

| # | Severity | Finding | Where | Task |
|---|---|---|---|---|
| S1 | Medium | Unbounded authenticated writes: no payload size cap, rate limit, or card/activity cap; receipts kept forever | `supabase/migrations/202611070002_activity_labels.sql:25-27,152-156` | 6 |
| S2 | Medium | Email OTP is the only factor: six digits, 600 s, no explicit rate limits, captcha, or session timebox | `supabase/config.toml:15-27` | 8 |
| S3 | Medium | Existing Android installs are signed with the public Expo debug certificate | `docs/DELIVERY.md:21` | 13 |
| S4 | Low | Card upsert `on conflict (id)` is not household-scoped | `202611070002_activity_labels.sql:65,69-72` | 7 |
| S5 | Low | Account deletion needs no fresh sign-in; deletion markers never purged; no `deno.lock` | `supabase/functions/delete-account/handler.ts:34-43` | 9 |
| S6 | Low | SQLite plaintext; WAL frames survive wipe; iOS backup inclusion unverified; export file can linger | `src/storage/expoDatabase.ts:14-15`, `App.tsx:313-317` | 10 |
| S7 | Low | iOS privacy manifest omits display name; retention undocumented | `app.config.ts:33-37` | 11 |
| S8 | Low | CI has no `npm audit` or secret scan; Postgres image pinned by tag; 4 moderate advisories in build tooling (`glob`, `minimatch`) | `.github/workflows/verify.yml` | 12 |

Verified sound: RLS and grants, SECURITY DEFINER functions (`search_path = ''`, membership re-checked under lock), invite tokens, edge function authorization, SecureStore token storage, parameterized SQLite, sign-out wipe, no secrets in tree or history, delivery scripts.

### Performance (static)

| # | Impact | Finding | Where | Task |
|---|---|---|---|---|
| P1 | High | Sync is never incremental: `hs_snapshot` ignores `p_cursor`; full history is downloaded, rewritten and re-parsed every 30 s | `202611070002_activity_labels.sql:160-176`, `App.tsx:173`, `localStore.ts:85-99` | 14, 15 |
| P2 | High | One tap costs about three full downloads because the app's own write echoes back through Realtime | `coordinator.ts:52-68`, `App.tsx:181-183` | 16 |
| P3 | High at scale | Dashboard is O(cards × activities) per render, renders while hidden, no memoization in `src/ui` | `Dashboard.tsx:93-94`, `format.ts:115-125`, `HouseSignalView.tsx:143,150` | 17 |
| P4 | Medium [measure] | SecureStore chatter: unchanged values rewritten on every launch; session re-read per request | `src/auth/secureStorage.ts:94-127`, `App.tsx:62,150` | 18 |
| P5 | Low | `hs_snapshot` takes `FOR UPDATE` for a read | `202611070001_house_signal.sql:91-95` | 14 |
| P6 | Low | Minor: non-virtualized history list (paged), unindexed `owner_id` / `actor_id`, RLS helper not wrapped in `(select …)` | various | Not planned |

### UI/UX and accessibility (0 P0, 2 P1)

Contrast: every text pair in use passes WCAG AA (lowest 5.07:1); borders pass 3:1.

| # | Severity | Finding | Where | Task |
|---|---|---|---|---|
| U1 | P1 | Action feedback renders at the top of the scroll view: off-screen for the user, and it shifts one-tap targets | `HouseSignalView.tsx:105-107`, `App.tsx:187-191` | 19 |
| U2 | P1 [device] | Accessibility focus is not moved on in-app navigation | `HouseSignalView.tsx:70-79` | 20 |
| U3 | P2 [device] | "Household" tab label likely breaks mid-word at moderate text sizes | `HouseSignalView.tsx:30-31`, `components.tsx:147-148` | 22 |
| U4 | P2 | Raw backend error strings reach users | `App.tsx:22,155,195,255,261`, `AccessScreens.tsx:40,120` | 5 |
| U5 | P2 | History, withdrawal and editing sit behind one unlabeled icon | `Dashboard.tsx:116` | 23 |
| U6 | P2 [device] | No VoiceOver escape; Android back exits the app from the code-entry step | `navigation.ts`, `AccessScreens.tsx:67-70` | 20 |
| U7 | P2 [device] | Conditionally mounted live regions may not announce on Android | `components.tsx:51,87`, `HouseholdSettings.tsx:53` | 21 |
| U8 | P2 | Sync-failure banner returns every 30 s after dismissal | `App.tsx:84,173` | 19 |
| U9 | P3 | Keyboard flow gaps; `Field` label and hint read twice | `AccessScreens.tsx:170-176`, `CardEditor.tsx:111-121`, `components.tsx:47-51` | 24 |
| U10 | P3 | Design-system drift: only `colors` is tokenized; off-spec panels; unused styles and icons | `src/ui/*` | 25 |
| U11 | P3 [device] | Platform and copy polish (Android ripple, refresh colors, modal status bar, duplicate "Check your email", invite code copy) | various | 25 |

Open from the earlier critique: presets are not grouped apart from the two custom types (`Explore.tsx:23-34`); folded into task 25.

## Architecture decisions

- **Server changes go in a new migration.** The two existing migrations are treated as applied; tasks 6, 7, 9 and 14 add new migration files rather than editing them.
- **Snapshot contract change is additive.** `hs_snapshot` returns an "unchanged" result when `p_cursor` equals the household revision; a full snapshot stays the fallback, so older clients keep working. `docs/CONTRACT.md` is updated in the same task.
- **Errors get one classifier.** Sync and direct RPCs share `remoteError`, which also maps categories to product copy; this fixes C5 and U4 together.
- **Refactors come last.** `App.tsx` is touched by many fixes, so the hook extraction (task 28) waits until the behavior fixes land, and orchestration tests follow the extraction.
- **Dead code is listed, not silently deleted.** Task 26 produces the removal list and removes only what is confirmed.

## Phases

1. **Correctness** (tasks 1–5): the two required bugs, then latent sync and error-path issues.
2. **Security hardening** (tasks 6–13): database limits, auth configuration, deletion, local data, privacy, CI, Android signing.
3. **Performance** (tasks 14–18): incremental sync, echo suppression, render cost, SecureStore.
4. **UX and accessibility** (tasks 19–25): feedback placement, focus, announcements, text scaling, polish.
5. **Structure and tests** (tasks 26–30): duplication, boundary validation, `App.tsx` extraction, test gaps.

Each phase ends with a checkpoint in [todo.md](todo.md).

## Parallelization

- Phases 2 and 4 are independent of each other and can run in parallel after phase 1.
- Within phase 2, tasks 6, 7, 9 and 14 all add migrations: run them one at a time.
- Tasks 1–5, 16, 18, 19 and 28 all edit `App.tsx`: one writer at a time.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Snapshot contract change breaks an installed older client | High | Additive response shape; keep full snapshot as default; test both paths in `tests/remote.test.ts` and `supabase/tests/backend.sql` |
| New write limits reject legitimate household use | Medium | Set caps well above real use (two adults); test at the boundary; return a clear rejection reason |
| OTP hardening locks the owner out of the hosted project | Medium | Change local `config.toml` first; apply hosted settings by hand with a signed-in session kept open |
| Fixes verified only in node tests regress on device | Medium | Phase 4 checkpoint requires an iOS and Android pass with VoiceOver, TalkBack and large text |
| `App.tsx` extraction changes race-sensitive ordering | High | Extract without behavior change; add orchestration tests immediately after (task 29) |
| Uncommitted working-tree changes mix with audit fixes | Low | Commit or stash the current store-preparation changes before starting task 1 |

## Open questions

- Is the app in real household use yet? If so, task 13 (replace debug-signed Android installs) moves to the front.
- What are the hosted Supabase rate limits and auth settings? Task 8 needs them read from the dashboard.
- C6: should revocation require a membership-specific signal instead of any `42501`? That is a contract change in `docs/CONTRACT.md` and needs a decision before it becomes a task.
- Is requiring a fresh email code before account deletion acceptable friction (task 9)?
- Should receipts be pruned by age or by count (task 6), and what retention should the privacy policy state (task 11)?
