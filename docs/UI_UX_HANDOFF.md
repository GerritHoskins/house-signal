# HouseSignal UI and UX redesign handoff

Prepare a warm, calm, approachable redesign of HouseSignal that feels distinctive and invites people to explore its existing capabilities. The first deliverable is a reviewable design concept and interaction prototype. Present it to the user before implementing the redesign in the app.

This brief is for a receiving UI/UX agent starting without chat context. It covers product intent, current screens, state semantics, implementation boundaries, migration sequencing, and acceptance. The current task creates the handoff; it does not implement the redesign or launch a receiving agent.

## Confirmed design decisions

The user answered an interview on 7 November 2026:

| Decision | User direction |
| --- | --- |
| Scope | Full UX overhaul while preserving existing features and data rules. Navigation, information hierarchy, and workflows may change. |
| Character | Warm, calm, and approachable for home use. |
| Main problem | The app “feels very generic and doesnt invite the user to explore and try things out”. |
| First deliverable | A reviewable design concept and interaction prototype before implementation. |
| Theme | A polished light theme first. |
| Language | Keep English. |

No reference app, mandatory color, logo, font, or additional accessibility need was specified. Treat those as design choices within this direction, not missing approvals. Retain the HouseSignal name and product purpose. If a later decision would change product semantics or add features, interview the user with a focused question.

## Product and everyday use

HouseSignal is a private activity board for two adults sharing one home, across iPhone and Android. It helps answer “What did we last report?”, “Who recorded it?”, and “When?”. One adult owns the household; the other is a member. Both can create and edit cards, record activities, correct reports, and export shared history.

The main journeys are:

1. Glance at the latest accepted reports and understand their age and attribution.
2. Record an activity directly from its card, including when offline.
3. Open a card to inspect history, withdraw a mistake, or resolve an incompatible laundry attempt.
4. Discover supported activities, preview a template, and deliberately create a useful card.
5. Invite the other adult and manage household access when needed.

The product records human reports. It cannot verify a physical condition. “No report” does not mean “not done”; an old report does not establish the current situation. This distinction must survive shorter copy, icons, illustrations, colors, and motion.

Supported cards are custom events, custom last-done activities, plants, laundry, and trash/recycling. Laundry uses explicit started, cycle finished, and removed reports. Local keyword suggestions help configure cards; no model receives the description.

## Design outcomes

Give the app a recognizable domestic character through coherent typography, spacing, shapes, color, and restrained visual details. A new palette alone will not address the user's concern. Make the next useful action clear, make supported possibilities inviting to browse, and keep administration secondary to everyday activity.

Use these as design evaluation targets, not claims of measured improvement:

- On the home view, a person can quickly identify the last accepted report, who made it, when, and whether their own new action is still pending.
- Recording remains a single deliberate action from a card. It gives immediate feedback after durable local saving and distinct feedback when shared acceptance changes.
- A new user can discover the supported card types without reading a long form first. A preview explains what a card records and what tapping its action will do.
- Exploring a preset or suggestion does not create a card or a report. Final confirmation creates the card; recording an activity remains a separate action.
- Empty, offline, rejected, and conflict states offer understandable next steps without implying unsupported recovery operations.
- Exceptional states remain visible without making every normal card look like a warning or technical status panel.

An appropriate concept could use inviting preset previews, brief contextual guidance, and a clear route back from exploration. These are options within the brief, not a fixed layout. Avoid adding a checklist, score, streak, reminder, or simulated household activity to make the app seem engaging.

## Checkout and source authority

Baseline inspected on 7 November 2026:

- Repository: `C:\Users\Gerrit\job-search\house-signal`
- Branch: `codex/implementation`
- HEAD: `b00c3fe9a982171ab4b7f7954f7b0fcb2482c752` — Record standalone Android and expanded acceptance checks.
- Working tree was clean before this handoff was added.
- No repository-local `AGENTS.md` or `.agents` routing directory was found in this checkout. The user's supplied collaboration instructions still govern work.

Recheck HEAD, Git status, and applicable guidance when starting. Preserve unrelated changes. Current implementation and [the contract](CONTRACT.md) describe behavior; [verification](VERIFICATION.md) records prior evidence; [delivery](DELIVERY.md) covers installation gates. [The implementation plan](../IMPLEMENTATION_PLAN.md) retains historical planning-only passages superseded by its opening note. Its selected and excluded feature scope still applies. Historical commit/push authorization in that document is not authorization for this redesign.

## Current interface and coverage map

All surfaces currently sit in one scrolling shell. Dashboard and Household are two top tabs. History and the editor replace the content and use explicit back buttons. There is no navigation library or native navigation stack in the current source.

| Surface and source | Current content and actions | Redesign coverage |
| --- | --- | --- |
| [Shell](../src/ui/HouseSignalView.tsx) | Brand, tagline, global error/notice, loading, configuration gate, access gate, tabs, keyboard/safe-area handling, pull to refresh | Loading, unconfigured build, feedback placement, screen transitions, back behavior, focus and screen announcements |
| [Sign-in and recovery](../src/ui/AccessScreens.tsx) | Email code, resend, change email, same-account recovery, damaged-credential reset | First use, invalid input/code, delivery failure, offline, busy, expiry with saved reports, destructive reset confirmation/failure |
| [Household setup](../src/ui/AccessScreens.tsx) | Create/join choice, display name, household name/invite code, reconnect membership, sign-out/account deletion | Empty account, invalid/expired/unavailable invitation, full household, revoked access and rejected local changes |
| [Dashboard](../src/ui/Dashboard.tsx) | Household, sync and snapshot age, pending/error counts, manual sync, add card, empty board, accepted cards, queued card changes | Routine glance and record; all freshness, queue, conflict, and network combinations |
| [Card editor](../src/ui/CardEditor.tsx) | Four presets, optional local suggestion form, card details, type choice, report-button label, freshness interval | Discover, preview, choose, edit, validate, confirm, pending save, return path and unsaved input |
| [Card history](../src/ui/CardHistory.tsx) | Local queue, shared history, provenance, separate times, correction/dismissal controls, edit card, 20-row pagination | Accepted, withdrawn, conflict, dismissed, rejection, blocked action explanations, long history |
| [Household settings](../src/ui/HouseholdSettings.tsx) | Members/roles, invites and native sharing, export, sign-out, leave, household/account deletion | Owner/member variants, full household, offline restrictions, sharing failures, explicit destructive consequences |

Current visual foundations are centralized in [components.tsx](../src/ui/components.tsx): `Button`, `Field`, `Tag`, `Panel`, `Heading`, `Body`, and `Caption`. The palette uses warm canvas `#F5F3EC`, white panels, green ink `#183A36`, primary `#17665B`, and muted green `#536B64`, with amber warnings and muted red errors. System fonts, rounded bordered panels, and repeated full-width buttons dominate. There is no custom font setup, icon system, illustration library, or animation system in the inspected UI.

The layout uses 20-point outer padding and gaps, a 680-point maximum width, 20-point panel radius, 12-point button radius, minimum button height 50, field height 52, and tab height 48. Title/body/caption sizes are 32/16/14; tags are 12. These are baseline facts, not fixed design constraints. Preserve or improve readable scaling and comfortable targets.

## Source-backed usability opportunities

These findings come from source inspection and need validation in the prototype and on devices:

| Finding | Design implication |
| --- | --- |
| Brand, heading, household name, a large sync panel, and card-section controls precede the activities | Establish a clearer hierarchy with the main task easy to reach; keep snapshot age and exceptions discoverable |
| Every card repeats explanatory text and stacked state labels | Design consistent concise state language and progressive detail without hiding pending/rejected/conflict status |
| Preset buttons and a template-description form compete before card details | Give exploration a clear entry and show an understandable preview before asking for configuration |
| Feedback sits at the top of the same ScrollView | Specify feedback visible at the action site plus accessible announcement/focus behavior; do not rely on scrolling back up |
| The enqueue notice can remain after later sync acceptance | Derive persistent status from current state; do not leave “waiting to share” visible after the action is accepted |
| Saving a new card closes the editor, but the card is absent from the accepted board until sync | Show a clearly pending creation outcome and prevent confusion or accidental duplicate creation |
| History correction/dismissal controls disable while a card has pending work | Provide an adjacent explanation and a truthful next step |
| Editor “Back to household” actually returns to history for edits | Use destination-accurate navigation and specify cancel/back/unsaved-input behavior |
| No explicit Android hardware-back handling or focus restoration was found | Define these interactions as part of navigation design and later native validation |
| Choice buttons mostly signal selection by color/tone only | Specify accessible selected state for preset, create/join, and card-kind controls |
| A shortened internal laundry cycle ID is shown in ordinary history | Prefer meaningful cycle context; move technical detail out of the main reading flow unless it helps a decision |

## State and wording contract

State dimensions can coexist. For example, an old accepted report can have a new pending local report while the phone is offline. A conflict and a rejected operation are different outcomes. Do not compress all conditions into one green/amber/red status.

| State | What the interface must communicate | Action behavior |
| --- | --- | --- |
| No accepted report | Nothing has been reported; physical situation unknown | Allow a deliberate report on an accepted card |
| Recent report | Named person's report and report time | Never imply verification or automatic completion |
| Old report | Report exceeds the user-chosen interval; current situation unknown | No reminder, prescribed action, or automatic record |
| Clock disagreement | Reporting phone time differs; retain timestamps | Keep acceptance order stable |
| Pending | Saved durably on this phone; other person may not see it | Sync reuses the same operation; independent event reports can still queue |
| Accepted | Present in the accepted shared snapshot | Show actor, original wording, report time, and shared time in history |
| Rejected | Not shared; retain original action and rejection reason | Do not automatically retry as a new action or silently reinterpret it |
| Conflict | Incompatible laundry attempt retained, not applied | Explicitly dismiss; a new report is a separate deliberate action |
| Withdrawn | Original report remains, excluded from effective state | Show who corrected it and its linked corrective record |
| Offline | Saved snapshot and last-sync time, plus local queue | Recording remains available with an authorized cached household whose access has not been revoked; online administrative actions are unavailable |
| Sync/server failure | Sharing failed; preserve snapshot and queued work | Offer existing sync/retry path; do not mislabel every server failure “offline” |
| Expired session | Reconnect the same account; saved work is retained | Reauthentication is distinct from destructive sign-out |
| Access revoked | Shared cache cleared and queued work rejected after reconnect | Recheck membership or join through a valid invitation; never restore old cache by rendering it |

Use concise natural copy while retaining meaning. Distinguish “Saved on this phone” from “Shared”, “Withdraw report” from deleting a record, and “Dismiss attempt” from applying a laundry transition. Exact wording can improve; the underlying promises cannot change.

## Behavior that must survive migration

1. **Report identity and durability.** A deliberate report captures the displayed card name, action label, phone event time, card revision, and operation ID at the action boundary. Local success follows persistence. Transport retries retain that ID and payload; distinct intentional reports stay distinct.
2. **Immutable history.** Later card edits never relabel accepted, pending, rejected, corrected, or conflicting records. Use captured wording and existing formatting helpers. Legacy missing wording is explicitly unavailable, not reconstructed from the current card.
3. **Time and ordering.** History sorts by accepted household revision, not phone clock. Phone event time and server acceptance time remain distinct. Current UI pagination adds 20 records at a time; underlying snapshots contain complete history.
4. **Card configuration.** Card name is 1–80 characters; action label 1–40; values are trimmed. Freshness is blank/null or 1–8760 whole hours. Kind and preset are immutable after creation. A revised offline configuration can cause a queued report to be rejected; retain its original wording and explain that outcome.
5. **Laundry.** Started → finished → removed requires three explicit reports. Starting after idle/removed creates a new cycle. A pending laundry change blocks the next transition. Neither elapsed time nor conflict dismissal changes the accepted cycle.
6. **Corrections.** Both members can withdraw shared reports through appended corrective records. Laundry corrections work backward from the latest effective transition. Corrections themselves cannot be corrected. Dismissed conflicts remain in history.
7. **Templates.** Suggestions are local configuration proposals available during new-card creation. Choosing one fills a new-card draft for review; final confirmation queues card creation. Existing-card editing is separate and cannot change kind/preset. None of these steps records an activity or infers a freshness interval.
8. **Roles and invitations.** Household capacity is two adults. Only the owner manages invitations, removes the other member, or deletes the household. Invitations are single use with 24-hour expiry. Preserve generic failure handling for unavailable invitations and rate limits.
9. **Session and data scope.** Expiry preserves cached history and queued actions. Explicit sign-out/reset clears phone data after a loss warning. Account/household changes must use controller and storage cleanup/fencing; navigation state must not leak previous household content.
10. **Leave and deletion.** Leaving ends access but does not delete the account or anonymize earlier reports. Member account deletion retains shared facts/correction links with “Deleted member” attribution. The owner must delete the household before deleting their account. Household deletion erases shared records. Offline copies and existing exports cannot be promised immediate recall.
11. **Export.** Authorized accepted history exports as JSON through native sharing. Pending/rejected phone-only changes, credentials, and invitation secrets are excluded. This is not backup/restore.
12. **Connectivity.** Keep recording available when offline or during account recovery if an authorized cached household is present and access has not been revoked. Unconfigured, signed-out, first-use, and revoked states must not gain recording controls. Invitation creation/revocation, membership changes, export, and deletion require connectivity and valid authentication. Sharing/copying an existing invitation code remains available offline. Synchronization rechecks membership before upload.

No card deletion/archive/reordering, rejected-action editing, or retry-as-new callback is currently exposed. `LocalStore.discardRejected()` exists internally, but the UI action contract has no discard operation. If a concept proposes these controls, flag them as an additional behavior decision rather than presenting them as available capabilities.

## Technical integration map

The preferred migration boundary is [HouseSignalViewProps and HouseSignalActions](../src/ui/types.ts). The view receives session/configuration/loading state, local snapshot and outbox, busy/sync/online state, notices/errors, invitation state, and promise-returning actions. Actions reject on failure; the controller exposes the error. Preserve drafts on failure and close/save only after the relevant callback succeeds.

| File or area | Responsibility and migration guidance |
| --- | --- |
| [App.tsx](../App.tsx) | Auth, lifecycle, network, queue, sync, operation IDs, native export, cleanup and destructive actions. Reuse callbacks; avoid network/storage side effects inside redesigned presentation components. Small UI integration changes may be needed later, with regression coverage. |
| [HouseSignalView.tsx](../src/ui/HouseSignalView.tsx) | Screen state, selected card, access gates, scrolling, safe areas, keyboard avoidance, announcements, 30-second presentation clock. Primary navigation seam. |
| [components.tsx](../src/ui/components.tsx) | Existing token and primitive seam. Specify replacement tokens and all component states before migrating screens. |
| [format.ts](../src/ui/format.ts) | Captured wording, report projection, elapsed/absolute time, queue filtering, next action. Preserve semantics even if display copy changes. |
| [Domain types](../src/domain/types.ts), [rules](../src/domain/rules.ts), [templates](../src/domain/templates.ts) | Shared data model and product rules. Reuse these projections and validation rather than a second UI-only truth model. |
| [Local store](../src/storage/localStore.ts), [database adapter](../src/storage/expoDatabase.ts) | Scoped transactional snapshot/outbox and late-response fencing. Database is `house-signal.sqlite`. A visual/navigation migration requires no data reset or schema change. |
| [Sync coordinator](../src/sync/coordinator.ts), [remote transport](../src/remote/supabaseRemote.ts) | Serialized sync, receipts, error categories, authorized snapshots. Triggers include foreground, reconnect, active 30-second interval, and Realtime invalidation. |
| [Auth client](../src/auth/client.ts), [credential storage](../src/auth/secureStorage.ts), [reset flow](../src/auth/resetSession.ts) | Email OTP and native secure credentials. Preserve recovery and cleanup distinctions. |
| [App config](../app.config.ts), [build profiles](../eas.json), [Windows build plugin](../plugins/withWindowsCmakePaths.js) | Native identity/configuration. Keep app ID `dev.housesignal.app`, signing continuity, and local storage through upgrades. |
| [Supabase setup](../supabase/README.md), [migrations](../supabase/migrations), [deletion function](../supabase/functions/delete-account/handler.ts) | Backend contract and authorization. No backend migration is expected for this redesign. |

Use current `Card` objects from the latest authorized snapshot when invoking actions. Do not construct stale card projections that discard revisions or cycle IDs. Navigation changes must preserve the reset on user/household changes and handle the selected card disappearing from a refreshed snapshot.

The repository uses Expo `58.0.23`, React `19.3.0`, React Native `0.88.1`, TypeScript, SQLite, Supabase, SecureStore, and native sharing. These are installed version facts, not upgrade recommendations. There is no web app, Storybook, rendered-component test harness, or navigation dependency configured in the inspected project.

Light mode is set in app config and dark status-bar text in `App.tsx`. Match system chrome, keyboard/forms, refresh indicators, and native confirmations to the chosen light design. Configuration supports default orientation and tablets, iOS deployment target 16.4, Android minimum API 26; those values are not verified coverage claims.

## Concept and prototype deliverables

Produce the following before app implementation:

1. **Design rationale and navigation map.** Tie the concept to the user's generic/uninviting concern. Show the primary task, exploration path, history/correction path, and household management path. Include back, cancel, unsaved-draft, and focus behavior.
2. **Visual foundations.** Specify named color roles, typography, spacing, radii, borders/elevation, icon/illustration approach, and motion rules. Cover primary/secondary/destructive actions, fields, selected choices, cards, status indicators, notices, loading, empty states, and confirmations. Prefer assets that can be maintained in the existing stack; state any proposed package/license requirement.
3. **Reviewable key screens.** Show onboarding/sign-in, empty and populated home, preset discovery/preview, card configuration, detail/history, correction/conflict, and household settings. Include representative exception states and owner/member differences.
4. **Clickable prototype.** Demonstrate first-card discovery → preview → confirm, a deliberate report → pending → accepted, history → withdrawal, and laundry conflict → dismissal. Include offline and recovery examples. Use clearly synthetic data and visibly identify simulated saving/sharing.
5. **Implementation mapping and open decisions.** Map each proposed surface/component to the current source and action boundary; identify any new behavior or dependency separately. Include the state matrix, responsive behavior, copy, and asset source/license notes.

A local, self-contained prototype is a suitable default. A browser prototype can illustrate interactions but is not native acceptance. Alternatively, use a development-only fixture view around the existing props contract if it can be isolated without changing production behavior or installing packages. Keep fixtures outside the real authentication flow; an unconfigured production build must continue to show setup-required content, never sample household records.

No Figma destination was requested. Do not publish to Figma, create external design files, or upload household data without instruction. After presenting the concept and prototype, stop for the user's design review before implementing the app redesign; that review point is an explicit interview decision.

## Migration sequence after design review

| Step | Work | Exit condition |
| --- | --- | --- |
| 1. Baseline | Revalidate checkout/guidance; capture existing screens with synthetic fixtures; run current checks | Before states and behavior expectations recorded; existing failures separated |
| 2. Foundations and shell | Implement approved tokens/primitives and navigation/access shell | Components cover all interaction states; back/focus/safe-area/keyboard behavior defined; gates preserved |
| 3. Home and exploration | Migrate activity cards, empty board, preset previews, editor and save feedback | One-tap reporting, draft confirmation, pending creation, and all freshness/queue states remain accurate |
| 4. History and recovery | Migrate history, corrections, conflicts and contextual feedback | Original wording/order retained; blocked actions explained; audit relationships visible |
| 5. Access and management | Migrate sign-in/recovery, create/join, roles, invitations, export and destructive confirmations | Owner/member permissions and loss warnings retained; failure paths usable |
| 6. Regression and native review | Run checks and the scenario matrix; review standalone builds where access exists | Evidence recorded per device/build; unverified gates remain explicit |

Keep steps small and reviewable; avoid a simultaneous storage, backend, or dependency rewrite. Preserve the existing app identity, database name/schema, outbox and credential keys. Upgrading must not require clearing app storage, signing out, or reinstalling. Preserve the signing key so an installed update retains pending data. No OTA update path is configured.

For rollback, retain a known working UI revision/artifact and revert only redesign-owned code changes when needed. Do not reset the database or delete pending actions to restore an old appearance. A rollback build must remain compatible with the same local schema and signing identity. Git commits, builds requiring paid/external services, installation/distribution, and publication require the applicable explicit authorization.

## Prototype fixtures and acceptance matrix

Use fictitious people, a fictitious home, and synthetic timestamps/activities. A small baseline can contain a custom event, balcony plants with an explicit interval, recycling without an interval, and laundry in each lifecycle phase. Fix a reference clock for deterministic preview states; exercise device clock/timezone differences separately.

| Scenario | Expected result |
| --- | --- |
| Loading/unconfigured build | Honest progress/setup message; no fake success or sample household exposed as live data |
| First sign-in, resend, invalid code, offline | Clear steps and actionable failures; email/OTP keyboard/autofill semantics retained |
| Create/join, invalid invitation, household already full | Capacity, role and online restrictions preserved; no guessed-token information disclosed |
| Empty board → browse presets → preview → confirm | Browsing is reversible; no report is created; card creation shows pending then accepted accurately |
| Custom event and last-done cards | Correct supported semantics, input bounds, and explicit optional freshness interval |
| No report, recent, old, future phone time | Distinct truthful states, attribution/time readable, meaning not carried by color alone |
| Multiple offline event reports, process kill/reopen, reconnect | Local queue survives; distinct actions remain distinct; same-operation retry creates no duplicate |
| Pending card creation/edit and stale offline report after another phone edits | Original wording retained; pending configuration understandable; rejected stale report visibly not shared |
| Laundry pending transition and simultaneous reports from both phones | Next transition gated while pending; incompatible attempts remain conflicts; no automatic cycle advancement |
| Withdraw event; undo laundry in reverse; dismiss conflict | Correct audit links, effective state recomputed, no erased original, no implicit replacement report |
| More than 20 history records, clock/timezone change | Stable acceptance ordering, older-history access, separate report/shared timestamps |
| Rename card/change label; legacy missing wording; deleted member | Historical text remains captured; missing values disclosed; anonymous attribution handled |
| Expiry with saved queue, account switch, damaged credentials | Expiry preserves work; switch scopes correctly; reset warns of loss and handles cleanup failure |
| Revocation/deletion while second phone is offline | Reconnect clears shared cache/rejects unauthorized work; old data never reappears |
| Owner/member/no-household settings | Correct available actions; owner deletion prerequisite; distinct leave/account/household effects |
| Sign-out/reset/deletion with pending work; cancel and failure | Specific consequences and loss warning; cancellation preserves data; no false success |
| Invitation sharing/export available, cancelled, or failed | Native behavior explained accurately; export includes only accepted authorized data |
| Long 80-character card/household names, 80-character existing person name, 40-character action label | Wrapping and actions remain usable. New-name UI input currently caps at 60, but backend member names can reach 80; render the full contract safely. |
| Small phone, enlarged text, keyboard, landscape, tablet width | No clipped critical text/actions; scrolling, safe areas and input visibility work |
| VoiceOver/TalkBack and Android back/iOS return | Logical reading/focus order, named actions, selected/disabled semantics, reliable return and announcements |
| Standalone update with pending records | App works without Metro; update preserves queue/identity and reconnect completes safely |

Preserve comfortable touch targets at least comparable to the current 48–52 point controls; allow text to grow instead of forcing fixed card heights. Measure contrast for the actual palette and state combinations. Specify reduced-motion behavior if introducing motion. The current app already has labels, text status, some live announcements, wrapping, and safe-area handling; it does not have completed native accessibility validation.

## Running and verifying

Read [README](../README.md), [backend setup](../supabase/README.md), and [delivery](DELIVERY.md) before native or connected work. Node 24.3+ is required; the repository records successful local checks on Node 26. Android native work requires SDK/JDK 21; iOS native work requires macOS/Xcode. Do not update packages or lockfiles without explicit approval. On an uninstalled checkout, `npm ci` restores the existing lockfile versions.

```powershell
# Existing source and semantic regression checks
npm run check

# Metro for an already installed development client
npm start

# Native development builds when the target environment is available
npm run android
# Run on macOS with Xcode for iOS
npm run ios

# Production bundle compilation for both mobile targets
npx expo export --platform android --platform ios --output-dir .local/export
```

Real shared flows require the configured HTTPS Supabase project URL and publishable key using [.env.example](../.env.example), migrations, email code templates, and the deletion function. Never put service-role/admin secrets in the client. No hosted Supabase configuration was supplied in the recorded delivery baseline. Do not provision hosted services or silently substitute mocks to claim connected verification.

During this handoff preparation, `npm run check` passed: TypeScript and **63 tests**, zero failures/skips. No application source was changed. Existing tests cover domain rules, captured history wording, SQLite durability/transactions, scope fencing, retries, sync, auth storage/reset, transport errors, and deletion authorization. They are not rendered-screen, navigation, or native accessibility tests. Add focused interaction verification when implementing changed behavior; do not install a new test framework without approval.

[VERIFICATION.md](VERIFICATION.md) separately records earlier Android/iOS production bundle exports, CI database checks with 84 SQL assertions plus concurrency tests, and Android development/standalone launch on Fairphone 5 / Android 15. Those checks were not rerun for this documentation task. The Android launches displayed the unconfigured setup screen. The machine-local `.local/android-standalone.png` is a historical launch reference, not an exact current-source baseline or evidence of connected UX; recapture the current shell before visual comparison. Preserve its current end-user setup gate and keep developer configuration instructions outside product screens.

Still required for household-use acceptance: iPhone native build/install, configured two-phone Auth/RLS/Realtime and email delivery, device races/restart/reconnect, native sharing/deletion, enlarged text, VoiceOver/TalkBack, and signed updates retaining pending work. A prototype or passing unit suite cannot close those gates. Record device, OS, build, scenario and outcome when executing them; keep unavailable checks explicit.

## Scope and completion boundaries

The design phase is complete when the user can review the concept and clickable prototype, understand the proposed navigation and distinctive visual direction, inspect key exceptional states, and see how the design maps to the existing contracts. App migration begins only after that review and implementation authorization.

The later implementation is complete when the approved design covers every existing flow, truthful state/permission behavior is preserved, meaningful automated checks pass, and available native acceptance results and remaining external gates are documented. The migration must preserve existing data and pending actions.

Existing exclusions remain: comments; backdating/manual time edits; pet presets; manually confirmed conditions; backup/restore; private diagnostics; reminders/quiet hours; widgets; phone shortcuts/quick actions; NFC; voice capture; duplicate warnings; AI text capture; natural-language history queries; suggested freshness intervals; guests; smart-home sensors. The product also excludes public launch/monetization, scores/rewards, surveillance, child accounts, location tracking, medication decisions, and door/security actions. Discoverability improvements must work within the supported product.

Do not commit, push, publish, deploy, update Jira/Figma, change production data, add dependencies, modify lockfiles, or create paid/external resources based on this handoff alone. Current authorization is for the handoff. The future agent should perform the requested concept/prototype work when explicitly assigned, then honor the user's review checkpoint.

## Receiving agent prompt

> Read `docs/UI_UX_HANDOFF.md` in the HouseSignal repository and revalidate its baseline against the current checkout. Create an English, light-theme design concept and clickable interaction prototype for a full UI/UX overhaul. Make HouseSignal warm, calm, distinctive, and inviting to explore; the user finds the current app generic and uninviting. Preserve all existing features, truthful report semantics, offline behavior, immutable history, roles, and data rules. Use synthetic data and existing dependencies for local prototyping. Cover the main screens and important exceptional states, and map your proposal to the existing UI action contract. Present the concept and prototype for review before implementing changes in the app. Interview the user only for unresolved choices that materially change scope or behavior. Do not commit, push, publish, provision services, or update dependencies without explicit authorization.
