# HouseSignal

A private household status board: see what was last reported, who recorded it, and how fresh that information is.

## Project direction

Decision recorded on 2026-11-06: start as a private personal project. The working name remains **HouseSignal**.

- Intended use: the owner's household, initially two adults.
- Confirmed platform requirement: iPhone and Android must work together in the same household.
- Commercial research is background context. Interviews, payment experiments, branding work, and a public launch are not prerequisites for this private version.
- Source stays local for now. No remote repository or private distribution channel has been selected, and no backend or build service has been provisioned.
- Stack selected on 2026-11-07: React Native + Expo + TypeScript, SQLite on each phone, and Supabase Postgres/Auth for shared data and identity. Hosted Supabase is the planning baseline; project, region, and service plan remain open.

## First implementation milestone

Two people on different phone platforms can record and read the same household activity, with a trustworthy history and visible synchronization status.

Selected core scope (2026-11-07; full sequence and acceptance criteria in [the implementation plan](IMPLEMENTATION_PLAN.md)):

1. One household with an invite-only second adult.
2. A small shared dashboard with named activity cards.
3. One-tap event recording with actor and event time.
4. Last-reported information that distinguishes an unknown condition from an old report.
5. Per-card history, correction, and reversal of mistaken records.
6. Live updates while connected and durable queued records while offline.
7. Household access checks, membership removal, and a way to export or delete data.
8. Custom activity cards and suggested card templates with explicit confirmation.
9. Accessible interaction, private installation/updates, and reliability checks on both phone platforms.

The selected presets are laundry, plants, and trash/recycling, alongside custom event or last-done cards. The dog feeding/walking preset is excluded.

## What a card means

| Kind | Example | Meaning |
| --- | --- | --- |
| Event | Recycling taken out at 08:15 by Alex | Someone reported taking it out. The app cannot verify it physically. |
| Lifecycle | Laundry started; completion not reported | Each transition needs a report. A timer never marks the cycle complete. |
| Last done | Plants watered six days ago | The recorded elapsed time, without an assessment of plant health. |

Show event time separately from recording/synchronization time when they differ. Offline information must remain visibly provisional or potentially outdated.

Retries must not duplicate an event. Separate reports must remain separate unless a person corrects them. Conflicting lifecycle updates must be visible rather than silently treated as physical truth.

## Excluded from the selected plan

- Comments, manual backdating/time edits, the dog preset, and manually confirmed condition cards.
- Backup/restore work and a private diagnostics feature.
- Reminders, widgets, phone shortcuts, NFC stickers, and voice capture.
- Possible-duplicate warnings, AI text interpretation, natural-language history questions, and suggested freshness intervals.
- Temporary guest access and smart-home integrations.

These are removals, not a deferred roadmap. Suggested card templates remain selected: propose a supported configuration for the user to confirm, without creating activity records. The suggestion mechanism/provider is undecided; AI is not required for core recording or synchronization.

## Boundaries

The initial project excludes chore scores, rewards, surveillance, children's accounts, medication-administration decisions, and door/security automation.

Private use still requires clear sharing, authorized access, and honest status information. Do not commit credentials or household records.

## Technical status

Application implementation has not started and is not authorized by the stack decision. The chosen architecture uses `expo-sqlite` for local records and a durable outbox, Supabase RPCs/RLS for accepted shared operations and permissions, and Realtime notifications to trigger reliable catch-up. Expo Build/EAS is the planned cloud-build route. Exact versions, sign-in method, minimum OS versions, project configuration, and private installation method remain undecided.

The [implementation plan](IMPLEMENTATION_PLAN.md) contains 29 selected items totaling a rough 30.5–57.5 person-days, excluding integration contingency, learning, hardware access, fees, and external distribution waiting time. This unchanged scope-selection baseline has not yet been recalibrated for the chosen stack and is not a calendar commitment.

The first technical slice should prove a shared card on an actual iPhone and Android phone, including an offline record, reconnect, repeated retry, and correction. Choose the smallest architecture that supports that slice; a general event-sourcing framework is not a requirement.
