# HouseSignal

A private household activity board for two adults on iPhone and Android. Reports say what someone recorded, who recorded it, and when. They never prove a physical condition.

Built with Expo 58, React Native, TypeScript, SQLite, and Supabase. This private repository contains the app, database migrations, account-deletion function, tests, and private-build profiles. Hosted deployment and real two-phone acceptance remain required before household use; see [verification](docs/VERIFICATION.md).

## Run locally

Use Node 24.3+ (tests use `node:sqlite`; validated with Node 26), npm, and Android SDK/JDK 21 or macOS/Xcode for iOS.

```powershell
npm ci
Copy-Item .env.example .env
# Set the HTTPS project URL and publishable key in .env.
npm run check
npm run android
```

On macOS, use `npm run ios`. For an installed development client, `npm start` starts Metro. An unconfigured build opens a setup-required screen; it never substitutes fake household data. Only the public project URL and publishable key belong in the mobile environment. Never commit service-role keys, signing secrets, personal records, or exports.

Apply migrations and configure email-code sign-in using [backend setup](supabase/README.md). Supabase email templates must include `{{ .Token }}`. A fresh email code also recovers an existing account. No passwords or browser redirects are required. Installation and startup do not provision hosted resources.

## Included flows

- Email-code identity and secure sessions; household creation and single-use, expiring invitations.
- Custom event/last-done cards, laundry cycles, plants, and trash/recycling. Local template suggestions require review and confirmation.
- One-tap reports, paginated per-card history, corrective records, and explicit resolution of incompatible laundry reports.
- Durable offline queue; pending/rejected/accepted states; report time separate from acceptance time; explicit missing/outdated information.
- Foreground, reconnect, periodic and Realtime-triggered catch-up; retry receipts; transactional snapshots and authorization.
- Owner-managed invitations/removal, leaving, authorized JSON export, household deletion, and account deletion with anonymized shared attribution.
- Wrapping text, text state labels, screen-reader labels/announcements, and comfortable touch targets. Real VoiceOver/TalkBack verification remains required.

## Rules and limits

Both adults may create cards, record, correct shared reports, and export. Only the owner invites/removes the other adult or deletes the household. The owner must delete the household before deleting their own account. Member account deletion removes access and anonymizes contributions; shared facts/correction links remain. Leaving does not delete an account or anonymize history.

SQLite is scoped to the person/household and relies on the app sandbox and device encryption, without additional SQLCipher encryption. Android backup is disabled. Credentials are chunked in SecureStore with device-only iOS keychain access. Explicit sign-out clears the local queue/snapshot after a loss warning. Expiry preserves them for recovery. Removal clears accepted cached records and rejects queued actions on reconnect. Permanently offline copies and shared exports cannot be remotely recalled.

History is ordered by acceptance revision; phone event time is shown separately and may disagree with the clock. Each report retains the card name and action label captured when it was recorded. Editing a card cannot rewrite its history; queued reports using an older card configuration are explicitly rejected for review. Laundry transitions require explicit reports. Laundry corrections undo the latest effective transition first; undo dependencies before older transitions. Conflicts stay visible until dismissed, after which a person can deliberately report against the current cycle. One laundry transition per card can be pending at a time; multiple independent event/last-done reports can be queued offline.

Snapshots fetch complete household history and paginate its local display. This deletion-safe design targets a small private household; larger histories need measured server pagination. Receipts last for the household lifetime. Provider backup retention depends on the chosen service configuration.

Excluded features in [the plan](IMPLEMENTATION_PLAN.md) remain excluded, including comments, backdating, pet presets, reminders, sensors and AI capture/query. Templates run locally without sending descriptions to a model.

## Builds and structure

The selected local route uses standalone Android APKs and the owner's Mac/Xcode Personal Team for iPhone. See [delivery](docs/DELIVERY.md) for repeatable build/install scripts, signing checks, and profile renewal. The Android private-key transition remains a separate approval because the existing acceptance app uses Expo's public debug key. `eas.json` retains optional cloud-build profiles; no EAS project, paid cloud build or store upload was created. Actual native and hosted results are recorded in [verification](docs/VERIFICATION.md).

| Path | Responsibility |
| --- | --- |
| `App.tsx` | Session, lifecycle, native integrations and actions |
| `src/ui/` | Mobile screens and confirmations |
| `src/domain/` | Card semantics, projections, freshness and templates |
| `src/storage/` | Transactional SQLite queue, scope and response fencing |
| `src/sync/`, `src/remote/` | Sync coordination and Supabase transport |
| `src/auth/` | Secure credential storage and Auth client |
| `supabase/` | Authorized RPCs/RLS, deletion and database tests |
| `tests/` | Domain, SQLite, sync, storage and transport regressions |

See [the contract](docs/CONTRACT.md) for wire formats/product decisions and [verification](docs/VERIFICATION.md) for results and outstanding checks.
