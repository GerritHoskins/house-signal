# HouseSignal — private implementation plan

> Implementation was explicitly authorized on 2026-11-07, together with a private GitHub repository, commits, and pushes. Historical planning-only statements below are superseded by that request. Selected/excluded scope remains unchanged. See `docs/VERIFICATION.md` for actual evidence and remaining acceptance gates.

Scope selected on **2026-11-07** through the interactive planner. This document records **29 kept items** and **17 excluded items**. It authorizes planning only; application implementation has not started.

Stack confirmed on **2026-11-07**: **React Native + Expo + SQLite + Supabase**, using TypeScript. This decision updates the plan only; do not start implementation yet.

## Outcome and boundaries

Two adults in one private household can use an iPhone and an Android phone to record and read household activity, understand how current each report is, and repair mistakes without silently losing history.

The selected card scope is **custom activity cards, laundry, plants, and trash/recycling**. Suggested card templates are included as a configuration aid. The dog feeding/walking preset is excluded.

An entry is a report, not proof of a physical condition. An elapsed timer, inferred routine, template suggestion, or missing report never creates a completed activity. Separate reports remain separate unless a person corrects them. Retrying transmission of the same report must not create another event.

The source remains local. React Native with Expo is the mobile framework; SQLite is the local database; Supabase Postgres and Supabase Auth provide shared storage and identity. Hosted Supabase is the planned deployment baseline; no project, region, service plan, or infrastructure has been provisioned. Exact package versions, sign-in method, minimum OS versions, and private installation method remain undecided. No commercial validation, monetization, branding, public launch, scores, rewards, surveillance, child accounts, location tracking, medication decisions, or door/security actions belong to this plan.

## Chosen stack and architecture

One React Native application serves both phones. Keep UI, household rules, local persistence, and synchronization in separate modules within that application. Use a small Supabase backend for shared state and server-authorized operations.

| Layer | Planned choice | Responsibility |
| --- | --- | --- |
| Mobile application | React Native + Expo + TypeScript | Shared iPhone/Android screens, navigation, platform integration, and build configuration |
| Local persistence | SQLite through `expo-sqlite` | Cached accepted records, pending records, durable outbox, synchronization cursor, and schema migrations |
| Session storage | `expo-secure-store` adapter for Supabase Auth | Store session credentials separately from household records; handle storage errors and explicit sign-out cleanup |
| Shared storage and identity | Hosted Supabase Postgres + Supabase Auth | Authoritative accepted history, household membership, invitations, account identity, and data ownership |
| Authorization and mutations | Postgres Row Level Security and narrowly scoped database functions called through RPC | Membership enforcement, atomic acceptance, idempotency, corrections, and lifecycle revision checks |
| Synchronization | Application-owned TypeScript sync coordinator + Supabase Realtime notifications | Upload queued operations and pull accepted changes; Realtime prompts a pull rather than serving as the durable history |
| Privileged operations | Small Supabase Edge Functions where required | Auth-admin account deletion or a future external template-provider call, with explicit authorization and server-held credentials |
| Build workflow | Expo development builds and standalone preview/release builds; Expo Build/EAS is the planned cloud-build route | Build both platforms; choose signing, accounts, and the final private distribution route before household use |

The local database feeds the interface, including clearly marked pending actions. Supabase is authoritative for accepted shared records and permissions. SQLite and Supabase do not synchronize automatically; the following behavior belongs to the selected `offline`, `replay`, `live-sync`, and `conflicts` packages.

1. **Record atomically on the phone.** Save the pending report and its outbox entry in one SQLite transaction before acknowledging local success. The outbox retains the same operation ID across restarts and retries.
2. **Upload through an authorized operation.** A database function derives the actor from the authenticated session, checks current membership in the database, validates the payload and any expected lifecycle revision, and handles the write atomically. Never trust a client-supplied actor or stale membership claim alone.
3. **Return an explicit result.** An operation is accepted, rejected, or requires conflict resolution. Retrying an accepted operation returns its existing result; reusing its ID with a different payload is rejected. Preserve distinct reports and incompatible transition attempts for the selected correction/resolution flow.
4. **Pull accepted changes reliably.** Synchronize on launch, foreground resume, reconnect, and relevant Realtime notifications. Use a transaction-safe per-household revision/cursor, with server writes serialized appropriately; an ordinary sequence number alone must not allow out-of-order commits to hide changes. Commit pulled records and the advanced cursor together in SQLite.
5. **Reconcile local state.** Mark acknowledgements and errors visibly. Pull deletion markers or a fresh authorized snapshot when a cursor is no longer valid, so deleted data cannot reappear. Recheck membership before applying further shared work; removal blocks new server operations and queued uploads. Indefinitely offline copies cannot be promised immediate remote erasure.

Use a small relational model for households, members, invitations, cards, activity records, correction references, operation receipts, and synchronization revisions. Laundry records carry a cycle identity and expected revision. Keep event time separate from server acceptance time. Final schema and retention rules remain implementation decisions within these packages.

Protect exposed tables with RLS and explicitly secure RPC execution and privileged functions. Keep administrative Supabase keys and any template-provider credentials on the server. Store auth credentials through the secure-storage adapter, and decide local database protection and cleanup rules before implementation. SecureStore persistence does not replace current server authorization.

For the selected suggested-template feature, retain a bounded proposal-and-confirmation interface. The mechanism/provider remains open; a provider call, if chosen, runs behind an authorized server function. Templates never create activity records.

Plan the first technical proof on actual iPhone and Android development builds. Household-use acceptance must also cover standalone preview/release builds that run without the development server. Exact Expo SDK-compatible versions, native build configuration, private signing/distribution, and device compatibility are checked when implementation is separately authorized. Cloud build capability does not remove Apple's signing requirements or the need for real-device testing.

Reference documentation: [Expo SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/), [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/), [Expo Build](https://docs.expo.dev/build/introduction/), [private distribution](https://docs.expo.dev/build/internal-distribution/), [Supabase database functions](https://supabase.com/docs/guides/database/functions), [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security), and [Realtime changes](https://supabase.com/docs/guides/realtime/postgres-changes).

## Effort and sequencing

The selected estimates total **30.5–57.5 person-days** for one developer. This is the unchanged scope-selection baseline; it has not been recalibrated or validated for the chosen Expo/Supabase stack. These are rough incremental work estimates, not calendar durations or delivery commitments. Shared foundations count once. Integration contingency, learning time, hardware access, service fees, and external distribution waiting time are excluded. Re-estimate after resolving the remaining technical decisions and completing the first two-phone exercise.

Complexity and effort are different: **Low** means contained work; **Medium** means several flows or data rules; **High** means substantial platform, synchronization, permission, or integration uncertainty. Appeal describes expected household benefit, not measured demand.

| Order | Work package | Items | Person-days |
| --- | --- | ---: | ---: |
| 1 | Mobile foundation and private household access | 8 | 10.5–18.5 |
| 2 | Explicit records, custom cards, and trustworthy history | 8 | 7.5–14 |
| 3 | Synchronization and shared dashboard | 4 | 4–8 |
| 4 | Selected presets and suggested templates | 4 | 3.5–7 |
| 5 | Membership control, data ownership, and final verification | 5 | 5–10 |
| **Total** | | **29** | **30.5–57.5** |

Dependencies below use the stable IDs in each item heading. All dependencies are selected, and the listed sequence places prerequisites before their dependents. Items in the same package may proceed independently where their dependencies permit.

These packages describe dependency order, not separate releases. Apply access checks, accessible interaction patterns, and relevant verification as each flow is built. Start the real-phone checks early; complete their full acceptance gate after every selected flow exists. Their effort is counted once in package 5.

The first technical milestone is a custom activity card shared between the two phones: explicit recording, visible pending state, restart while offline, reconnect, safe repeated retry, and correction. Use the smallest architecture that proves this; a general event-sourcing framework is not required. Presets and suggested templates follow that working core.

## 1. Mobile foundation and private household access

### Mobile app foundation (`mobile-base`)

- **Complexity / effort:** Medium · 2–3 days. **Depends on:** none.
- **Purpose and appeal:** Set up the shared app shell, navigation, and build configuration so the selected features have a usable mobile home.
- **Work boundary:** React Native, Expo, and TypeScript setup, app navigation, and one initial mobile development build. Compatibility with the other platform is counted separately.
- **Acceptance:** An Expo development build opens the app shell on the chosen initial platform with the planned native dependencies available.

### iPhone + Android support (`platforms`)

- **Complexity / effort:** High · 2–3 days. **Depends on:** `mobile-base`.
- **Purpose and appeal:** Support both phone platforms in the same household so neither adult needs to change phones. This retains the confirmed mixed-phone requirement.
- **Work boundary:** Expo native configuration and platform differences for the second mobile target beyond the mobile foundation. Final device verification is counted in `device-tests`.
- **Acceptance:** Both platforms perform every selected core flow; neither is only a desktop preview or static prototype.

### Shared storage & secure transport (`storage`)

- **Complexity / effort:** Medium · 2–3 days. **Depends on:** none.
- **Purpose and appeal:** Keep accepted household records in a shared source of truth so both phones consult the same history.
- **Work boundary:** Supabase Postgres schema/migrations, secured data access and RPCs, storage protection, and environment configuration. Hosted Supabase is planned; project, region, service plan, and provisioning remain pending.
- **Acceptance:** Shared access uses protected transport. Source files contain no credentials or household records; authorization is enforced by `isolation` before shared operations are usable.

### Sign-in & session handling (`identity`)

- **Complexity / effort:** Medium · 1–2 days. **Depends on:** `storage`.
- **Purpose and appeal:** Identify the person reading or recording information, provide accountable attribution, and prevent anonymous household entry.
- **Work boundary:** Supabase Auth integration, the secure session-storage adapter, session expiry, sign-out, and account recovery. Sign-in/recovery method remains open. Validate credential storage failures and cleanup behavior on both platforms.
- **Acceptance:** The server derives the actor from the authenticated session rather than trusting a submitted actor ID. Expired sessions and recovery have explicit outcomes.

### One shared household (`household`)

- **Complexity / effort:** Low · 0.5–1 day. **Depends on:** `identity`.
- **Purpose and appeal:** Group two adult members and their cards in one private space with a setup suited to personal use.
- **Work boundary:** Household creation and membership model; no multiple-household management.
- **Acceptance:** Every card and record belongs to one household, and access uses its current membership.

### Household authorization & isolation (`isolation`)

- **Complexity / effort:** High · 1.5–3 days. **Depends on:** `household`.
- **Purpose and appeal:** Check membership and permissions on every shared operation so a leaked link or identifier does not expose private information.
- **Work boundary:** Supabase RLS policies, RPC permissions, and read/write/subscription authorization based on current database membership, including negative access checks. Privileged server operations perform explicit caller authorization.
- **Acceptance:** Guessing another household or card ID never grants access. Unauthorized reads, writes, and subscriptions are rejected.

### Expiring, revocable invitations (`invites`)

- **Complexity / effort:** Medium · 0.5–1.5 days. **Depends on:** `identity`, `household`, `isolation`.
- **Purpose and appeal:** Connect the second adult's phone through a predictable private invitation flow.
- **Work boundary:** Hashed invitation tokens, expiry, revocation, rate limiting, and atomic acceptance.
- **Acceptance:** Expired, revoked, or consumed invitations cannot be reused; concurrent acceptance cannot consume the same invitation twice.

### Private installation & updates (`delivery`)

- **Complexity / effort:** Medium · 1–2 days. **Depends on:** `mobile-base`.
- **Purpose and appeal:** Install and update usable builds on personal phones so the project works away from a development session.
- **Work boundary:** Expo development and standalone preview/release build profiles, signing, and the selected private distribution route. Expo Build/EAS is the planned cloud-build route; account setup and external builds are future implementation work. External waiting time and fees are excluded from effort.
- **Acceptance:** Both adults have a repeatable installation and update path covering the selected iPhone and Android targets. Household builds run without a development server. The route and any renewal requirements are documented before household use.

## 2. Explicit records, custom cards, and trustworthy history

### Cards & one-tap recording (`reports`)

- **Complexity / effort:** Medium · 3–5 days. **Depends on:** `household`, `isolation`, `mobile-base`.
- **Purpose and appeal:** Record an activity immediately from a named card, reducing messaging and the effort of remembering what happened.
- **Work boundary:** Card configuration, durable event writes, feedback, and input validation. Optional comments, voice entry, and AI interpretation are excluded.
- **Acceptance:** A deliberate tap creates an explicit report. An estimate, template suggestion, or reminder never creates one. Failure is distinguishable from acceptance.

### Who, when & report provenance (`metadata`)

- **Complexity / effort:** Low · 0.5–1 day. **Depends on:** `reports`.
- **Purpose and appeal:** Distinguish actor, event time, recording time, and source so a person can judge a report instead of interpreting an unexplained checkmark.
- **Work boundary:** Server-derived identity, consistent metadata, and readable time labels. Manual backdating and time-editing controls are excluded.
- **Acceptance:** Event time and later recording/synchronization time remain distinguishable. Human reports have explicit provenance; the schema must not mislabel a future source as a human report. This does not add sensor integration.

### Custom activity cards (`custom-cards`)

- **Complexity / effort:** Low · 0.5–1 day. **Depends on:** `reports`.
- **Purpose and appeal:** Name simple event or last-done cards that match the household's actual recurring questions.
- **Work boundary:** Bounded creation and editing using supported semantics, not an arbitrary workflow designer.
- **Acceptance:** A custom card explicitly uses event or last-done semantics rather than an ambiguous Boolean. Its action produces the corresponding explicit report.

### Per-card activity history (`history`)

- **Complexity / effort:** Low · 0.5–1 day. **Depends on:** `reports`, `metadata`.
- **Purpose and appeal:** See earlier activity in order without searching a chat conversation.
- **Work boundary:** History queries, pagination, and readable event presentation.
- **Acceptance:** Separate reports are preserved; pending entries are recognizable. Ordering remains consistent with the chosen event-time and acceptance-order rules.

### Undo, corrections & audit trail (`corrections`)

- **Complexity / effort:** Medium · 1–2 days. **Depends on:** `history`.
- **Purpose and appeal:** Repair an accidental or mistaken record without leaving a misleading dashboard.
- **Work boundary:** Corrective records, permission checks, and recomputation of the displayed state. Does not add optional comments or manual event-time editing.
- **Acceptance:** A correction identifies the affected record, what changed, and who corrected it. The dashboard and history reflect that correction. Data deletion may override ordinary history retention as described in `deletion`.

### Idempotent retries (`replay`)

- **Complexity / effort:** Medium · 0.5–1 day. **Depends on:** `reports`.
- **Purpose and appeal:** Make repeated transmission of one action safe so a flaky connection does not invent extra activities.
- **Work boundary:** Stable operation IDs persisted in SQLite, transactional operation receipts and uniqueness in Postgres, and rejection of a reused ID with a different payload. Membership is checked even on retries.
- **Acceptance:** A timeout after server acceptance followed by retry produces one event. Distinct user actions retain distinct IDs and are not automatically merged.

### Pending & last-synced indicators (`sync-status`)

- **Complexity / effort:** Low · 0.5–1 day. **Depends on:** `metadata`.
- **Purpose and appeal:** Distinguish a local pending report from shared accepted information so a person knows when the other phone may have a different view.
- **Work boundary:** Acknowledgement, error, and snapshot-age states.
- **Acceptance:** Offline snapshots disclose their age. Pending, rejected, and accepted reports are distinguishable; an error never looks like successful sharing.

### Competing-report resolution (`conflicts`)

- **Complexity / effort:** High · 1–2 days. **Depends on:** `reports`, `metadata`, `corrections`.
- **Purpose and appeal:** Preserve both people's reports and resolve incompatible transitions without silently overwriting either account.
- **Work boundary:** Revision checks, deterministic displayed state, and an explicit resolution path.
- **Acceptance:** Both phones converge after synchronization. Incompatible lifecycle updates remain visible until resolved; a conflict does not silently become a claim of physical truth. This is distinct from the excluded possible-duplicate warning feature.

## 3. Synchronization and shared dashboard

### Live updates & reconnect catch-up (`live-sync`)

- **Complexity / effort:** Medium · 1–2 days. **Depends on:** `reports`, `metadata`, `replay`.
- **Purpose and appeal:** Refresh shared reports and retrieve missed activity so the other phone learns about a report without a separate message.
- **Work boundary:** Supabase Realtime as a change signal, authenticated pulls using a transaction-safe server revision, and catch-up on launch, resume, and reconnect. Include deletion propagation and invalid-cursor recovery; subscriptions alone are insufficient for catch-up.
- **Acceptance:** Reconnect retrieves accepted events missed during disconnection, including when a realtime message was lost. Receiving a duplicate delivery does not duplicate history.

### Durable offline recording (`offline`)

- **Complexity / effort:** High · 2–4 days. **Depends on:** `reports`, `live-sync`, `sync-status`, `replay`, `conflicts`.
- **Purpose and appeal:** Continue recording in a basement or during an outage and upload later.
- **Work boundary:** `expo-sqlite` records and outbox written in one transaction, local schema migrations, restart recovery, rejection handling, and retries through the sync coordinator. Apply fetched records and cursor advancement atomically.
- **Acceptance:** Queued reports survive app restart and later synchronize without duplication. The server rejects new uploads from revoked members; the phone shows rejection rather than shared success. Concurrent incompatible updates use the explicit conflict path.

### Unknown & outdated information (`freshness`)

- **Complexity / effort:** Medium · 0.5–1 day. **Depends on:** `metadata`.
- **Purpose and appeal:** Show missing reports and information older than a chosen interval so old observations do not become confident answers.
- **Work boundary:** Freshness intervals, empty states, and wording across selected card types; no notifications or inferred interval suggestions.
- **Acceptance:** No recorded activity is never presented as proof that the activity did not happen. Old reports retain their timestamp and an explicit age/unknown state.

### Shared glanceable dashboard (`dashboard`)

- **Complexity / effort:** Low · 0.5–1 day. **Depends on:** `reports`, `live-sync`, `metadata`.
- **Purpose and appeal:** Read the household's latest reports in one place without opening several histories.
- **Work boundary:** Board UI over the shared data; card behavior, freshness, and synchronization state are counted in their own packages.
- **Acceptance:** Each displayed result identifies the last report and its time without claiming physical verification. The selected freshness and pending-state indicators remain visible.

## 4. Selected presets and suggested templates

### Laundry lifecycle (`laundry`)

- **Complexity / effort:** Medium · 2–4 days. **Depends on:** `reports`, `metadata`, `conflicts`, `corrections`.
- **Purpose and appeal:** Track started, cycle finished, and removed as distinct reports so an unfinished process is clearer than a completed checkbox.
- **Work boundary:** Cycle identity, valid transitions, late reports, and conflict presentation.
- **Acceptance:** An elapsed timer never marks laundry finished or removed. Conflicting or late transitions are associated with the correct cycle and resolved explicitly.

### Plants last-watered preset (`plants`)

- **Complexity / effort:** Low · 0.25–0.5 day. **Depends on:** `reports`, `freshness`.
- **Purpose and appeal:** Remember when a plant or group was last reported watered without relying on memory for an infrequent activity.
- **Work boundary:** Preset configuration using the shared last-done and freshness behavior.
- **Acceptance:** The displayed date is a report, not a botanical recommendation; an old date does not automatically trigger a watering record.

### Trash / recycling preset (`trash`)

- **Complexity / effort:** Low · 0.25–0.5 day. **Depends on:** `reports`, `metadata`.
- **Purpose and appeal:** Record that trash or recycling was taken out, making handoffs between people easier.
- **Work boundary:** Preset event actions. Pickup-calendar integration is not included.
- **Acceptance:** Taken out is an attributed event report, not a claim that the bin is currently empty.

### Suggested card templates (`ai-templates`)

- **Complexity / effort:** Medium · 1–2 days. **Depends on:** `custom-cards`.
- **Purpose and appeal:** Suggest a supported card configuration from a short description, potentially reducing setup effort for unusual activities.
- **Work boundary:** Validate proposed configurations and require user confirmation. Curated templates remain the comparison baseline; the suggestion mechanism and any AI provider are undecided.
- **Acceptance:** Only supported card semantics can be accepted. A person reviews and confirms a suggestion before it creates or changes a card. Suggestions do not create activity records, invent arbitrary workflow behavior, or silently add removed presets.

## 5. Membership control, data ownership, and final verification

### Leave household & revoke access (`revoke`)

- **Complexity / effort:** Medium · 0.5–1 day. **Depends on:** `isolation`, `invites`.
- **Purpose and appeal:** Remove a member and stop future shared access when household participation changes.
- **Work boundary:** Membership checks, session/subscription cleanup, and cached-access handling.
- **Acceptance:** New server operations are denied after removal, including a later upload of a queued offline record. Subscription access is revoked. Indefinitely offline cached copies cannot be promised remote erasure; the interface and deletion rules must reflect that limitation.

### Export household records (`export`)

- **Complexity / effort:** Low · 0.5–1 day. **Depends on:** `history`, `isolation`.
- **Purpose and appeal:** Obtain a portable household history so information is not trapped in the project.
- **Work boundary:** Authorized export of times, attribution, and correction references. An export is not a backup-and-restore feature.
- **Acceptance:** Export matches the requesting person's authorized history and excludes credentials, invitation tokens, and unauthorized data.

### Account & household data deletion (`deletion`)

- **Complexity / effort:** Medium · 1–2 days. **Depends on:** `isolation`, `identity`.
- **Purpose and appeal:** Stop using the project and remove personal or household records with a clear effect on shared history.
- **Work boundary:** Account and household deletion rules, member-visible effects, and treatment of local copies. Ownership and deletion policy must be decided before implementation.
- **Acceptance:** Leaving and deleting are distinct actions. Authorized deletion overrides ordinary append-only history where necessary, and a later sync does not resurrect deleted records. The remaining adult's view and the limits on erasing offline copies are explicit.

### Accessible, comfortable interaction (`accessibility`)

- **Complexity / effort:** Medium · 1–2 days. **Depends on:** `dashboard`.
- **Purpose and appeal:** Support large text, screen readers, readable states, and comfortable tap targets for small-screen or one-handed use.
- **Work boundary:** Apply these patterns throughout implementation; this package completes verification and corrections across the selected flows.
- **Acceptance:** Essential information does not depend on color alone. Selected flows work with screen readers and enlarged text on both target platforms without hiding necessary actions or status information.

### Two-phone reliability checks (`device-tests`)

- **Complexity / effort:** Medium · 2–4 days. **Depends on:** `mobile-base`, `reports`, `live-sync`.
- **Purpose and appeal:** Exercise real iPhone and Android behavior that a desktop preview cannot establish.
- **Work boundary:** Begin with the first shared-card slice in actual Expo development builds; complete the checks after all selected flows are present, including standalone preview/release builds. Cover races, restarts, local migrations, session persistence/cleanup, clock/timezone changes, applicable denied permissions, and platform regressions.
- **Acceptance:** Accepted history converges after offline, reconnect, lost-response, and repeated-retry scenarios. Clock changes do not corrupt ordering. Corrections and lifecycle conflicts converge; revoked access and deletion remain effective through reconnect. Both adults can install/update builds and complete selected flows on their respective phones.

## Excluded from the implementation backlog

These are explicit removals, not a deferred roadmap. Adding one requires a new scope decision. Keep only the internal behavior already required by a selected item; do not implement an excluded user-facing feature under another name.

| ID | Removed item |
| --- | --- |
| `comments` | Optional short comments |
| `backdating` | Backdating & manual time edits |
| `pet` | Dog feeding / walking preset |
| `conditions` | Manually confirmed conditions |
| `backup` | Backup & restore checks |
| `diagnostics` | Minimal private diagnostics |
| `reminders` | Stale reminders & quiet hours |
| `widgets` | Interactive home-screen widgets |
| `quick-actions` | Phone shortcuts & quick actions |
| `nfc` | NFC sticker actions |
| `dictation` | Voice capture with confirmation |
| `duplicate-warning` | Possible duplicate warnings |
| `ai-capture` | AI-assisted text interpretation |
| `ai-query` | Natural-language history questions |
| `routine-suggestions` | Suggested freshness intervals |
| `guests` | Temporary sitter / guest access |
| `smart-home` | Smart-home sensor integration |

## Decisions still required

The core stack is decided. Resolve the following configuration and product rules within the selected work; they are not additional feature packages or authorization to create external resources.

1. **Expo configuration and build access:** Compatible Expo SDK/React Native/package versions, navigation and test tooling, initial development target, supported iOS/Android minimums, available real devices, and signing/build access. Choose versions when implementation starts; none are installed by this plan.
2. **Private distribution:** Final installation/update route for both phones, Expo/Apple accounts and credentials where required, renewal constraints, and any fees or external waiting time. Decide between the applicable iOS distribution routes before household use.
3. **Supabase deployment details:** Hosted project, region, service plan, transport and at-rest protection, and environment separation. Hosted Supabase is the planning baseline; do not provision or deploy as part of this update.
4. **Supabase Auth and household roles:** Sign-in/recovery method, secure-storage adapter details, invitation lifetime, who may invite/remove members, and who can correct records, export data, or delete the household.
5. **Event and conflict rules:** Concrete operation-ID and receipt schema, transaction-safe server revision allocation, event-time presentation, retry retention, lifecycle revisions, and correction permissions. Manual backdating stays excluded.
6. **Offline and deletion behavior:** SQLite schema/migrations and protection, session expiry while offline, outbox rejection display, cleanup on sign-out/removal, deletion-marker retention, and full refresh when an old cursor can no longer be served safely.
7. **Card configuration:** Supported custom event/last-done fields, laundry cycle transitions, and user-defined freshness intervals for selected cards. No arbitrary workflow builder or manual-condition mode.
8. **Suggested templates:** Curated/rule-based or AI-assisted mechanism; if an external provider is chosen, define credentials handling, transmitted configuration text, privacy, cost, failure behavior, and the confirmation boundary. This does not authorize sending household data to a provider now.
9. **Data ownership:** Effects of account deletion on shared attribution/history, household deletion rights, portable export format, and any storage-provider retention constraints. Do not add the removed backup/restore work package.

## Verification and completion

This is a plan, not evidence of a working app. No app scaffolding, package installation, Supabase project provisioning, Expo builds, native checks, or product tests have been performed. The stack choice does not authorize starting them.

For future implementation, each selected item's acceptance criteria must be demonstrated with the smallest relevant checks. The final household-use gate includes:

- Authenticated, authorized access; invalid invitations and guessed identifiers fail; removal blocks subsequent server access and queued uploads.
- One explicit action produces one accepted record through retries and reconnect; distinct reports remain distinct.
- Pending, unknown, old, rejected, and corrected information stays understandable on both phones.
- Offline records survive restart; both devices converge after reconnection and conflict resolution.
- SQLite transactions cannot leave a successful local report without its outbox operation. Pulled records and cursor advancement remain consistent through interruption; local schema migrations preserve pending records.
- Supabase permission/RPC tests reject unauthorized operations and mismatched operation-ID reuse. Concurrent accepted writes cannot be missed by the synchronization cursor.
- Selected cards and suggested configurations behave as specified; no suggestion or timer fabricates an activity.
- Export/deletion follow the agreed ownership rules; deletion is not undone by later synchronization.
- Both adults can install/update standalone household builds and use the selected flows without a development server, including accessible text and screen-reader behavior.

Record actual test results and remaining limitations when implementation is separately requested. This planning update does not authorize application code, dependency installation, commits, pushes, a remote repository, hosting, or publication.
