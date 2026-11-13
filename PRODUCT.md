# HouseSignal

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

Native iPhone and Android apps, with platform-appropriate navigation, back behavior,
safe areas, keyboard handling, accessibility, and system integrations. This is a
product requirement, not a claim that the current UI has completed native validation.
The existing codebase uses Expo, React Native, TypeScript, SQLite, and Supabase.
A browser prototype is a review artifact, not a web product or native acceptance.

## Users

Two adults sharing one home. One adult owns the household; the other is a member.
Both need to see what was last reported, who recorded it, and when, and to record
their own activities with little effort, including while offline.

Both adults can create and edit cards, record activities, correct shared reports,
and export accepted household history. Only the owner manages invitations, removes
the other adult, or deletes the household. A member can leave the household.

## Product Purpose

HouseSignal is a private household activity board. It helps two people maintain a
shared, attributable record of everyday activities without treating those records
as proof of the home's physical condition.

Success means a person can quickly understand the latest accepted report and its
age, distinguish phone-only work from shared information, deliberately record an
activity, and recover from mistakes or connectivity problems without losing or
misrepresenting history. These are product goals, not measured usability results.

## Positioning

HouseSignal combines a small shared activity board with explicit reporting,
offline recording, visible sharing states, and an auditable correction history.
It is not a chore-scoring system, a sensor dashboard, or a verification service.
No claim of market uniqueness or superiority is established.

## Operating Context

- Everyday use is a quick glance, a deliberate report from a card, or a visit to
  that card's history. Household administration is occasional work.
- People may use different operating systems, lose connectivity, or record while
  the other phone is offline. Phone clocks may disagree.
- Discovery and template previews explain supported activities before a person
  configures and confirms a card. Creating a card and recording an activity are
  separate actions.
- Email sign-in codes identify the person. A household has at most two adults;
  invitations are single-use and expire after 24 hours.
- The product is for private household use. Public launch and monetization are
  outside the agreed scope.

## Capabilities and Constraints

### Reports and shared state

- Supported cards are custom events, custom last-done activities, plants, laundry,
  and trash/recycling. Keyword suggestions run locally and only propose card
  configuration; descriptions are not sent to a model.
- A report says what a person recorded. No report does not mean an activity did
  not happen. An old report leaves the current situation unknown.
- Local acknowledgement means durably saved on this phone, not shared. Pending,
  accepted, rejected, conflict, withdrawn, and dismissed states have distinct
  meanings and must remain understandable when combined with offline or old data.
- Retries preserve the same operation identity and payload. Separate deliberate
  reports remain separate. A rejected attempt retains its original content and
  reason; it is not silently relabeled or retried as a new action.
- Report history retains captured card name, action wording, attribution, and
  phone event time. Shared acceptance time is separate. History order follows
  accepted household revision rather than the reporting phone's clock.
- Renaming or editing a card does not rewrite past reports. Stale queued reports
  are rejected when their captured configuration no longer meets the contract.
- Withdrawal appends a corrective record and preserves the original. Corrections
  cannot themselves be corrected.

### Cards and laundry

- Card creation requires deliberate confirmation and initially produces a pending
  card change, not an activity report. Editing cannot change an existing card's
  kind or preset.
- Card names are 1–80 characters; action labels are 1–40. A freshness interval is
  optional: blank, or a whole number from 1 to 8,760 hours. It labels older reports;
  it does not prescribe an interval, send reminders, or create reports.
- Laundry progresses through explicit started, cycle-finished, and removed
  reports. Time passing never advances a cycle. Pending laundry work blocks the
  next transition; independent event/last-done reports can queue separately.
- Incompatible laundry attempts remain conflicts. Dismissal appends an audit
  record without advancing the cycle or creating a replacement report. Laundry
  corrections undo the latest effective transition first.

### Access, recovery, and privacy

- Recording can continue offline or during same-account session recovery when an
  authorized cached household exists. First-use, signed-out, unconfigured, and
  revoked states do not gain recording access.
- Session expiry preserves cached information and queued work. Explicit sign-out
  or credential reset warns about local loss before clearing it. Account and
  household changes must keep local data isolated.
- Membership is checked again before sharing. Revocation clears shared cached
  records and rejects queued work when the phone reconnects. Permanently offline
  copies and existing exports cannot be promised immediate remote recall.
- Invitation creation/revocation, membership changes, export, and deletion require
  connectivity and valid authentication. An existing invitation can still be
  copied or shared offline.
- Leaving ends access without deleting the account or anonymizing earlier reports.
  Member account deletion preserves shared report facts and correction links with
  anonymized attribution. An owner must delete the household before deleting their
  account; household deletion erases shared records.
- JSON export contains authorized accepted history, excluding phone-only queued
  or rejected work, credentials, and invitation secrets. It is not backup/restore.
- Preserve installed app identity, local data, pending actions, and credential
  continuity through any redesign. Appearance changes do not justify data resets.

### Scope boundaries

There is no current UI for deleting, archiving, or reordering cards, or editing,
discarding, or retrying rejected attempts as new actions. Do not present these as
existing capabilities.

Excluded scope includes comments, backdating/manual time changes, pet presets,
manually verified conditions, backup/restore, private diagnostics, reminders,
quiet hours, widgets, phone shortcuts, NFC, voice capture, duplicate warnings,
AI capture or history queries, suggested freshness intervals, guests, sensors,
scores/rewards/streaks, surveillance, child accounts, location tracking, medication
decisions, and door/security actions.

## Brand Commitments

Retain the HouseSignal name and English product language. The user requested a
warm, calm, approachable character and a polished light theme first, addressing
the current interface's generic appearance and weak invitation to explore.

No mandatory logo, font, palette, or reference app has been established. The
Claude Design concept and prototype remain proposals awaiting user review; their
navigation, tokens, and illustrations are not an approved design system.

## Evidence on Hand

- [README.md](README.md): product overview, existing stack, workflows, and setup.
- [docs/CONTRACT.md](docs/CONTRACT.md): implemented data, authorization, reporting,
  synchronization, correction, and deletion contracts.
- [docs/UI_UX_HANDOFF.md](docs/UI_UX_HANDOFF.md): confirmed redesign brief,
  workflow/state coverage, constraints, and the review-before-implementation gate.
- [src/ui/types.ts](src/ui/types.ts): existing UI action boundary;
  [src/domain/types.ts](src/domain/types.ts) and
  [src/domain/rules.ts](src/domain/rules.ts): domain model and rules.
- [docs/VERIFICATION.md](docs/VERIFICATION.md) and
  [docs/DELIVERY.md](docs/DELIVERY.md): historical checks and remaining native,
  connected-service, installation, and distribution gates. Revalidate evidence
  against the current build before claiming acceptance.
- Private review artifacts: [Claude Design concept](https://claude.ai/artifact/PCCxCKWzCvxCnAF7wGEHUi)
  and [interactive prototype](https://claude.ai/artifact/Cw6T4TRteizakyqkto3Ndr).
  They use synthetic fixtures; the prototype keeps state in memory. Source/state
  checks do not establish rendered, native, or real two-phone behavior.

No measured usability improvement, testimonial, public-launch claim, or completed
connected two-phone/native accessibility acceptance has been established here.

## Product Principles

1. Tell the truth about reports: attribution and uncertainty survive every change.
2. Protect offline work and make the boundary between saved and shared explicit.
3. Preserve history; explain corrections and conflicts without erasing evidence.
4. Keep everyday reporting simple and exploration deliberate, within supported scope.
5. Respect household privacy, role boundaries, and each phone's native behavior.

## Accessibility & Inclusion

Preserve readable, scalable, wrapping text and comfortable touch targets. Status
meaning must use words and other cues alongside color. Controls need meaningful
names, selected/disabled semantics, predictable focus, and accessible feedback.
Support VoiceOver/TalkBack, safe areas, keyboards, platform back behavior, and
reduced-motion preferences if motion is introduced. Validate small phones,
enlarged text, and the supported larger layouts on native builds.

No additional user-specific accessibility need or named conformance target was
specified. Native accessibility and device acceptance remain verification work;
do not infer completion from a browser prototype.

## Review Boundary and Open Decisions

The product scope above was confirmed during Impeccable init on 7 November 2026.
The design concept must be reviewed before implementation is authorized. This
record does not approve the proposed visual system, navigation, or app migration.
Dark-theme work is outside the current light-first design deliverable.

If later work changes product semantics, adds a capability, or establishes a new
accessibility requirement, confirm that decision and update this record. Keep
surface-specific design decisions and workflow defaults in their own files.
