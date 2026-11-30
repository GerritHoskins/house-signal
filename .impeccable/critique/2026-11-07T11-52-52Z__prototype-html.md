---
target: HouseSignal design concept and interactive prototype
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:C:\\Users\\Gerrit\\.codex\\visualizations\\2026\\11\\07\\01a1b591-f073-77d0-8541-07a899a439e5\\housesignal-design\\interactive\\prototype.html"
target_fingerprint: "sha256:c9362fe9c06937b7e5eb0573fa2e8d9991bc7a735e4933fdfc36d9887ade6e12"
target_path: "C:\\Users\\Gerrit\\.codex\\visualizations\\2026\\11\\07\\01a1b591-f073-77d0-8541-07a899a439e5\\housesignal-design\\interactive\\prototype.html"
timestamp: 2026-11-07T11-52-52Z
slug: prototype-html
closed: true
---
Method: design review only (detector not applicable, native platform)

Keep the warm visual direction; revise the prototype before implementing it in the app. The cream, forest green, serif accents and domestic illustrations fit HouseSignal. The biggest opportunity is making everyday reporting quicker to scan and making exceptional states as trustworthy as the underlying product rules.

Design specificity: coherent and recognisably domestic, although the rounded-card composition is familiar. HouseSignal's strongest distinguishing feature should be clear attribution and honest saved-versus-shared information. More decoration will not solve the remaining problems. The concept's history artboard already communicates corrections more naturally than the interactive prototype.

Evidence: browser inspection of the local interactive prototype; static rendering of the Home, Explore and History concept artboards at 390 × 844; a sample of prototype history at 138% text size; source and product-contract review. These are heuristic findings, not a user study or native-device acceptance.

## Design health

Scores are 0–4, where 4 means excellent. All ten heuristics apply to this task-oriented app.

| Heuristic | Score | Main finding |
|---|---:|---|
| Visibility of system status | 2 | Pending corrections are mislabeled on Home. |
| Match with the real world | 3 | Domestic imagery works; audit terms leak into history. |
| User control and freedom | 3 | Back/cancel and correction controls exist; tab context is incomplete. |
| Consistency and standards | 2 | Concept and prototype differ in save outcomes and history presentation. |
| Error prevention | 3 | Explicit confirmation and laundry gating are useful safeguards. |
| Recognition rather than recall | 3 | Illustrated presets help; custom card distinctions need clearer labels. |
| Flexibility and efficiency | 2 | Tall cards and the extra post-save screen slow routine use. |
| Aesthetic and minimalist design | 3 | Cohesive visual language, but hierarchy spends too much room on framing. |
| Error recovery | 2 | Access-ended recovery omits an existing route and retained-attempt detail. |
| Help and documentation | 3 | Contextual explanations are present but repetitive. |
| **Total** | **26/40** | **Acceptable: important improvements before implementation.** |

## What works

- The warm palette and small household illustrations fit the confirmed brief. Keep them.
- Explore makes supported activities tangible before committing to a card. Previewing and configuring do not record an activity.
- The main reporting flow distinguishes saved-on-this-phone work from shared acceptance. Correction and dismissal dialogs explain consequences and retain history; the pending Home copy is the exception below.

## Priority improvements

### 1. P1 — Name pending corrections accurately

I reproduced this sequence: report watering, simulate acceptance, withdraw that report, return Home. The card says “Saved on this phone / Report watered · not shared yet”, even though the queued action is a withdrawal. This makes reversing a report look like recording another one.

Use operation-specific messages: “Withdrawal waiting to share”, “Dismissal waiting to share”, and “Card changes waiting to share”. A pending withdrawal should add “The earlier report still counts until this is shared.” Keep the accepted report visible separately.

Evidence: interactive/prototype.html lines 68–69 and 107; browser reproduction. Suggested command: $impeccable clarify.

### 2. P1 — Complete the access-ended recovery design

The rendered access-ended screen offers only “Join with a new invitation” and says only a new invitation can restore access. The existing app also offers a membership recheck. The prototype says queued actions were rejected but does not let the person inspect their retained details; its join/create path clears those attempts without the existing household-switch warning.

Restore “Check access again” alongside the invitation route, without implying that rechecking can override a genuine revocation. Show retained rejected attempts separately from cleared shared records, and explain their removal before changing households. This preserves existing behavior.

Evidence: interactive/prototype.html lines 36, 74–75 and 118; src/ui/AccessScreens.tsx lines 59–68; design-notes.html line 181. Suggested command: $impeccable harden.

### 3. P2 — Make Home a faster glance

In the running prototype's 690px-high app area, roughly 257px pass before the first card begins. Ordinary cards are about 218px high, and the older-report card is about 266px before a pending message is added. The concept has a different problem: half-width activity cards wrap short reports into many lines and leave uneven empty space.

Use one compact household header and consistent full-width activity rows. Lead with card name, last reported action, person and time. Keep state-specific information beside the relevant action; move repeated general explanations into details. Retain small illustrations, comfortable targets and growing text. Aim to expose at least two useful cards at a common phone size without shrinking the type.

Evidence: rendered prototype geometry and Home.dc.html at 390px. Suggested commands: $impeccable layout, then $impeccable distill.

### 4. P2 — Finish tasks in the right place

Renaming an existing card from “Balcony plants” to “Balcony herbs” leads to the same “A little place on your board” screen used for a new card. It shows the old card name, says “No activity has been recorded”, and demands another tap back Home. That can make an edit feel like a new card or obscure its existing history. The concept already specifies returning to the board with the pending card focused.

Keep deliberate review/confirmation. After new-card confirmation, show the pending card on Home. After an edit, return to that card's detail/history with “Changes saved on this phone” and the proposed changes clearly marked pending. Preserve the parent tab selection in nested views: Home for history/editing, Explore for new-card setup. Specify tab switching and draft preservation before native navigation is built.

Evidence: browser edit flow; interactive/prototype.html lines 66, 113, 121 and 126; NavMap.dc.html and design-notes.html line 94. Suggested command: $impeccable shape.

### 5. P2 — Make history read like a household timeline

The prototype shows revision numbers, repeated captured wording, both timestamps and raw text such as “Linked to original a5” in routine rows. That makes answering “What happened, and what changed?” unnecessarily hard. The concept artboard already has a better pattern: “Sam withdrew their report from Tue 20:55.”

Lead with action, person and report time; describe corrections and dismissals through human-readable relationships. Keep captured wording and shared time available in expandable record details. Preserve acceptance ordering internally without displaying numeric revisions. Show both times prominently when a clock discrepancy actually needs explanation.

Evidence: rendered prototype dismissal history and History.dc.html; interactive/prototype.html line 114. Suggested commands: $impeccable distill and $impeccable clarify.

## Cognitive load and emotional journey

Moderate cognitive load: three of eight checklist areas need work—single focus, hierarchy, and progressive disclosure. Explore presents five template choices; group the three familiar presets separately from the two custom patterns. The ten scenario controls are reviewer tooling, not app UI, and are not counted against the product.

The welcome and exploration feel inviting. Recording gives useful reassurance. The emotional weak points are correction and access loss, where the wording should be most precise. The full-screen save celebration also interrupts a routine task rather than providing a useful finish.

## Persona red flags

- Distracted housemate (Casey): spends too much scrolling on headers and spacious cards to reach the next activity.
- First-time user (Jordan): sees a watering label after withdrawing watering; “Custom event” versus “Custom last-done” still demands interpretation.
- Person using enlarged text (Sam): sampled history text wraps, but repetitive metadata makes the timeline lengthy. Browser text resizing is not VoiceOver/TalkBack or native Dynamic Type validation.

## Smaller refinements

- Keep warmth in welcome and empty states; use direct task headings such as “Edit card” instead of repeating “A little…” and “A name that feels familiar”.
- Correct “1 days ago”.
- Make the prototype and concept agree on navigation and completion behavior before either becomes an implementation reference.
- Damaged-credential reset is mentioned in the notes but lacks a corresponding prototype journey; treat it as unreviewed.
- Do not add reminders, streaks, bulk operations, or other excluded features to improve the heuristic score.

## Questions for the next prototype-only iteration

1. Which emphasis should lead: truthful status/recovery, a more compact Home, or clearer discovery?
2. Which scope do you prefer: the top three issues, all five issues, or a revised Home mockup first?

No app implementation, design artifact edits, commits, or publication were performed for this critique.
