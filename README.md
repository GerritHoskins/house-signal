# HouseSignal

A private activity board for two adults who share a home, for iPhone and Android. One person taps "Report watered"; the other sees what was reported, who reported it, and when.

A report is a note from a person. The app never measures or verifies anything in the home.

| Home | Card history | Explore |
| --- | --- | --- |
| <img src="docs/screenshots/home.png" width="240" alt="Home screen with cards for plants, laundry, recycling and the dishwasher, each showing its latest report"> | <img src="docs/screenshots/history.png" width="240" alt="History of the Plants card, listing who reported watering and when, with a control to withdraw a report"> | <img src="docs/screenshots/explore.png" width="240" alt="Explore screen offering ready-made cards for plants, laundry and recycling, and two custom card types"> |

| Sign-in | Household | Offline |
| --- | --- | --- |
| <img src="docs/screenshots/sign-in.png" width="240" alt="Sign-in screen asking for an email address to send a one-time code"> | <img src="docs/screenshots/household.png" width="240" alt="Household screen listing both adults, the invitation control and the history export"> | <img src="docs/screenshots/offline.png" width="240" alt="Home screen while offline, showing a saved copy and one report waiting to be shared"> |

Screenshots are from the Android app on 7 December 2026, showing a made-up household.

## Status

HouseSignal is a personal project. It is not in an app store and there is no hosted service to sign up for; to use it you build the app and run your own Supabase project. Automated tests cover the app logic and the database, and earlier builds ran on an Android phone and an iPhone. The current code has not been through a two-phone check yet; [verification](docs/VERIFICATION.md) records what was tested and what is still open.

## What you can do

- **Sign in with your email.** You get a one-time code; there is no password.
- **Share one household.** One adult creates it and invites the other with a single-use code that expires after 24 hours. A household holds two adults.
- **Add cards for the things you track.** Ready-made cards cover plants, laundry and recycling. You can also make your own, either as a record of each time something happens or as "when was this last done".
- **Report with one tap.** Each report keeps your name, the time on your phone, and the wording of the card when you tapped.
- **Follow laundry step by step.** Started, cycle finished, removed: each step is its own report.
- **See the history of every card.** Reports are never edited. A mistaken report is withdrawn, and the withdrawal stays visible.
- **Keep working offline.** Reports are saved on the phone and shared when it reconnects. The app always says whether you are looking at shared information or a saved copy.
- **Take your records with you.** Either adult can export the accepted history as a JSON file.
- **Leave or delete.** A member can leave. The owner can remove the other adult or delete the household. A member can delete their account at any time; the owner deletes the household first.

## What it does not do

- No sensors, automatic tracking, reminders or notifications.
- No scores, streaks or chore assignments.
- No comments, backdated reports or AI features. Card suggestions run on the phone and send nothing anywhere.
- No web version, and no households larger than two adults.

## Run it yourself

You need Node 24.3 or later, npm, and either the Android SDK with JDK 21 or a Mac with Xcode. You also need a Supabase project; [backend setup](supabase/README.md) explains the migrations and the email-code sign-in settings.

```powershell
npm ci
Copy-Item .env.example .env
# Set your project URL and publishable key in .env.
npm run check
npm run android
```

On a Mac, use `npm run ios`. With a development build already installed, `npm start` starts the bundler.

- A build without `.env` values opens a setup-required screen. It never shows made-up household data.
- Only the public project URL and the publishable key belong in `.env`. Never commit service-role keys, signing keys, personal records or exports.
- The Supabase email template must include `{{ .Token }}`. A new code also recovers an existing account.
- [Delivery](docs/DELIVERY.md) covers standalone Android builds, iPhone installs from Xcode, and signing.

## Rules and limits

Both adults may create cards, record, correct shared reports, and export. Only the owner invites/removes the other adult or deletes the household. The owner must delete the household before deleting their own account. Member account deletion removes access and anonymizes contributions; shared facts/correction links remain. Leaving does not delete an account or anonymize history.

SQLite is scoped to the person/household and relies on the app sandbox and device encryption, without additional SQLCipher encryption. Android backup is disabled. Credentials are chunked in SecureStore with device-only iOS keychain access. Explicit sign-out clears the local queue/snapshot after a loss warning. Expiry preserves them for recovery. Removal clears accepted cached records and rejects queued actions on reconnect. Permanently offline copies and shared exports cannot be remotely recalled.

History is ordered by acceptance revision; phone event time is shown separately and may disagree with the clock. Each report retains the card name and action label captured when it was recorded. Editing a card cannot rewrite its history; queued reports using an older card configuration are explicitly rejected for review. Laundry transitions require explicit reports. Laundry corrections undo the latest effective transition first; undo dependencies before older transitions. Conflicts stay visible until dismissed, after which a person can deliberately report against the current cycle. One laundry transition per card can be pending at a time; multiple independent event/last-done reports can be queued offline.

Snapshots fetch complete household history and paginate its local display. This deletion-safe design targets a small private household; larger histories need measured server pagination. Receipts last for the household lifetime. Provider backup retention depends on the chosen service configuration.

Excluded features in [the plan](IMPLEMENTATION_PLAN.md) remain excluded, including comments, backdating, pet presets, reminders, sensors and AI capture/query. Templates run locally without sending descriptions to a model.

## What is kept, and for how long

This describes what the code does today. It is not a published privacy policy.

| Data | Where | Kept until |
|---|---|---|
| Sign-in email and account ID | Supabase Auth | The account is deleted |
| Display name | Household membership | The member leaves, is removed, or deletes their account |
| Cards and reports, with the reporter's name as it was when recorded | Household | The household is deleted |
| Request fingerprints (a SHA-256 of each accepted or rejected request, never its text) | Household, not readable by members | The household is deleted |
| Invitation codes (stored as hashes) and failed-attempt counts | Household and account | The household or the account is deleted |
| Hourly request counter | Account | The account is deleted |
| Marker that blocks an account while it is being deleted | Account ID only | 24 hours after the last deletion attempt |
| Saved household copy and unsent reports | The phone | Sign-out, leaving, ended access, or another account signing in |
| Exported records file | The phone's cache | Sharing finishes, or the next launch |

- **A member who leaves or is removed** loses access, and their display name leaves the member list. Their earlier reports stay in the household history under the name they had, still linked to their account, so the remaining member keeps a complete record.
- **A member who deletes their account** has their earlier reports relabelled "Deleted member" and unlinked from the account. The report facts and correction links stay.
- **An owner** must delete the household before deleting their account. Deleting the household removes its cards, reports, invitations and request fingerprints.
- The email provider and Supabase keep their own delivery and access logs, which this app does not control.
- A phone that is offline cannot be wiped remotely; its saved copy is removed the next time it reconnects and learns that access ended.

## Project layout

| Path | Responsibility |
| --- | --- |
| `App.tsx` | Mounts the session hook and the view |
| `src/session/` | Sign-in, the local store and the sync lifecycle |
| `src/ui/` | Screens, navigation and confirmations |
| `src/domain/` | Card rules, freshness, templates and data parsing |
| `src/storage/` | SQLite store, the offline queue and exports |
| `src/sync/`, `src/remote/` | Sync coordination and the Supabase transport |
| `src/auth/` | Secure credential storage and the Auth client |
| `supabase/` | Migrations, the account-deletion function and database tests |
| `tests/` | App, storage, sync and screen tests |

More detail: [product brief](PRODUCT.md), [design](DESIGN.md), [wire formats and decisions](docs/CONTRACT.md), [verification results](docs/VERIFICATION.md) and the [audit task list](tasks/todo.md).
