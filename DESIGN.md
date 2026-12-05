---
name: HouseSignal
description: A warm, quiet visual system for a private household reporting app.
colors:
  canvas: "#F5EFE3"
  paper: "#FFFBF4"
  ink: "#1E2B24"
  muted: "#56604F"
  primary: "#2E5B45"
  primary-pressed: "#204332"
  primary-soft: "#E2EAD6"
  line: "#E3D9C6"
  outline: "#8C8371"
  sunk: "#ECE5D6"
  local: "#9E4424"
  local-soft: "#F6E2D6"
  warning: "#7A4F00"
  warning-soft: "#FAEDCC"
  danger: "#8F3426"
  danger-soft: "#F8E5DE"
typography:
  title:
    fontFamily: "Georgia, serif"
    fontSize: "32px"
    fontWeight: 400
    lineHeight: 1.21875
    letterSpacing: "-0.5px"
  heading:
    fontFamily: "Georgia, serif"
    fontSize: "22px"
    fontWeight: 400
    lineHeight: 1.318182
  card-title:
    fontFamily: "Georgia, serif"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1.3
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: "16px"
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.4375
  caption:
    fontFamily: "system-ui, sans-serif"
    fontSize: "14px"
    lineHeight: 1.5
rounded:
  tag: "8px"
  symbol: "10px"
  field: "12px"
  control: "14px"
  panel: "16px"
  modal: "20px"
spacing:
  small: "8px"
  stack: "12px"
  section: "16px"
  page: "20px"
  dialog: "24px"
  page-bottom: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  button-primary-pressed:
    backgroundColor: "{colors.primary-pressed}"
    textColor: "{colors.paper}"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  button-danger:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.danger}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  button-disabled:
    backgroundColor: "{colors.sunk}"
    textColor: "{colors.muted}"
  field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "12px 14px"
  panel:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.panel}"
    padding: "18px"
  tag:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.tag}"
    padding: "6px 10px"
  tab-selected:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.control}"
    padding: "8px"
---

# Design System: HouseSignal

## Overview

**Creative North Star: "A quiet shared notebook for home"**

The approved Revision 4 identity pairs warm cream surfaces, forest-green controls, terracotta local-change cues, serif headings, and familiar native body text. It makes a household report feel personal and easy to scan while keeping its author, time, and sharing state clear.

Expression belongs in the typography, small original geometric illustrations, and measured spacing. Routine reports use flat rows; richer paper surfaces support discovery, forms, and decisions. Motion acknowledges navigation or a real state change without delaying an action.

**Key Characteristics:**
- Warm light surfaces and restrained semantic color.
- Serif landmarks with readable native system text.
- Compact flat reporting rows and deliberate card discovery.
- Explicit pending, rejected, and accepted states.
- Small, interruptible motion with reduced-motion support.

This records the implemented system in `src/ui/components.tsx` and adjacent screens. It is not a native acceptance report. Android fixture review and production checks are separate evidence; native iOS, assistive-technology, and real multi-phone acceptance require their own validation.

**Units and portability:** React Native source numbers are logical layout units: points on iOS and density-independent units on Android. Text also follows the platform font scale. The frontmatter serializes those baseline numbers as CSS `px` for portable design panels; they are not physical screen pixels. Native code is the implementation authority. The sidecar's HTML/CSS components are illustrative web translations, not native renderings or replacements for native accessibility behavior. Its generated color ramps are preview aids, not additional production tokens.

## Colors

### Primary

Forest (`primary`) identifies deliberate actions, navigation selection, and recognizable line icons. The deeper pressed shade gives direct touch feedback. Soft sage (`primary-soft`) separates selected or explanatory surfaces without heavy borders.

### Secondary

Terracotta (`local`, `local-soft`) identifies work saved only on this phone. Amber (`warning`, `warning-soft`) carries age, conflict, or recovery context. Muted red (`danger`, `danger-soft`) identifies failures and destructive consequences. Each state has explicit text; color never carries its meaning alone.

### Neutral

Warm cream (`canvas`) is the app background. Light paper (`paper`) supports fields, previews, and dialogs. Green-black (`ink`) supplies main text; muted olive (`muted`) supports timestamps and explanations. `outline` defines interactive field and quiet-button edges, while `line` provides softer noninteractive separators. `sunk` marks disabled controls.

**The Sharing State Rule.** A local-change cue must never imply shared acceptance. Accepted-report text remains derived from accepted history.

The light palette is the only implemented theme. Artwork also contains its own approved illustration colors; those do not become status colors.

## Typography

Headings use Georgia on iOS and the platform `serif` family on Android. Body, labels, fields, and navigation use the native system font without a bundled font dependency. The frontmatter's font stacks are their portable preview equivalents.

The hierarchy is title (32/39), section heading (22/29), Home card title (20/26), body (16/24), label and action (16/23), and caption (14/21), expressed as baseline size/line-height in native logical units. The serif weights remain regular; action and report labels use semibold emphasis. Explore template headings use a slightly tighter 22/28 rhythm.

**The Full Text Rule.** Let names, labels, errors, and actions wrap. Preserve font scaling and adapt layout instead of shrinking critical text or truncating it. Decorative avatar initials on Home and Household are the sole exception because the full member names remain beside them or in the accessibility label.

## Layout

Content is centered with a maximum width of 680 logical units, page padding of 20, and bottom padding of 32. Stacks generally use 12; page-level groups use 20. Home report rows have 16 vertical padding, an 8-unit internal gap, and one fine separator between rows.

Home, Explore, and Household use a bottom tab bar at compact widths. A 124-unit left rail appears only when the window is at least 700 units wide and `width / fontScale` is at least 480. When that rail condition is false and `width / fontScale` is below 240, the bottom navigation stacks three full-width rows, each with its icon beside its label. This preserves whole navigation words on narrow windows with enlarged text. The stacked container uses a 4-unit gap and padding; each row has at least 48-unit height, 16-unit horizontal padding, and a 12-unit icon-to-label gap. Each journey retains its local state while switching tabs.

Explore lists ready-made cards and the two custom cards under separate headings. Each group uses two wrapping columns, and a group with an odd count gives its last template the full width. It becomes one column below 360 units or above a 1.2 font scale. Laundry sequence labels stack above a 1.1 font scale. Native safe areas, scroll containers, keyboard avoidance, and wrapping protect the available space; a large-font or keyboard layout must be checked on the actual platform.

## Elevation & Depth

The system uses no decorative shadows. Cream, paper, sage, separators, and spacing establish grouping. Home is flat by default; rounded paper containers are reserved for previews, fields, explanatory panels, invitations, and decisions. Modal decisions use a translucent ink backdrop and a centered paper surface, with scrollable content capped at 90% height and 460 logical units wide.

**The Quiet Surface Rule.** Group routine reports with spacing and separators. Give a container a visual boundary when it has a distinct interaction or decision to contain.

## Shapes

Gently rounded geometry follows purpose: tags use radius 8, card-symbol tiles 10, fields and history controls 12, buttons and selected tabs 14, panels and previews 16, and dialogs 20. Avatar circles remain geometric. Borders are normally 1 logical unit; invalid fields use 2.

Small original geometric SVG artwork lives in `assets/design`, alongside its native PNG renderings. It was extracted from the approved Revision 4 concept and prototype. Navigation icons render at 22 units by default; Home symbols at 40, Explore symbols at 52, and preview symbols at 110. Decorative images are excluded from the accessibility tree, while their related actions have text labels.

## Components

### Buttons

Primary buttons use forest on paper-colored text. Secondary buttons use paper with a forest edge; quiet actions use a transparent fill and the neutral interactive outline. Destructive actions use red text and edge on paper. Disabled controls use `sunk` and muted text. The minimum height is 48 logical units, with wrapping centered labels and 12-by-16 vertical/horizontal padding. Press feedback changes color rather than moving the target.

### Inputs / Fields

Fields have a persistent label, paper surface, neutral outline, a minimum height of 52, and contextual hint text. Errors add a stronger red edge plus readable text and accessibility announcement/hint semantics. Preserve native keyboard, selection, OTP, and text-entry behavior. Validation focuses the affected field and retains entered values.

### Navigation

The three destinations remain Home, Explore, and Household. Icons accompany visible labels; selected state uses sage plus stronger forest text and native accessibility selection semantics. Ordinary compact targets are at least 56 units tall, enlarged-text stacked rows at least 48, and rail targets at least 80. Back and cancel labels name the actual destination. Native Android Back follows the current journey; account and household boundaries clear presentation drafts.

### Cards / Containers

Explore templates use paper, a soft separator edge, generous original symbols, and a visible preview invitation. Browsing follows preview, configure, review, and explicit confirmation. Panels use an 18-unit inset with 14-unit gaps; ordinary report rows do not inherit panel styling.

### Tags

Tags provide short text states, using soft sage or amber with matching dark text. They are labels, not substitute actions. Their 8-unit corners and 6-by-10 padding keep them subordinate to the report.

### Reports, pending work, and history

The Home row separates the accepted report from phone-only changes. Its report action and history action remain distinct, with at least 48-unit targets. Older-report wording names the user's chosen interval and leaves the current physical situation unknown. Captured wording, attribution, reported time, shared time when relevant, and correction relationships remain available in history or disclosure details.

Confirmation dialogs retain their decision and show an inline error when an asynchronous action fails. Card save failures keep the reviewed details and show a retry explanation beside confirmation. Opening a form, previewing, or animating never records an activity.

### Motion

Navigation fades use 180 ms; nested transitions use 200 ms with at most 8 logical units of travel. New local work receives a terracotta cue over 120 ms; a changed displayed accepted snapshot receives sage over 180 ms. Both settle to the ordinary row. Reduced motion removes translation and shortens these custom fades to 80 ms. Initial rendering stays still, stale animations stop, and all timing remains independent of saving, focus, or domain state. Native modal fade behavior belongs to the platform and is separate from these custom timings.

## Do's and Don'ts

### Do:
- **Do** preserve the warm light palette, serif landmarks, and native system body text.
- **Do** keep routine reports compact, flat, and readable at enlarged text sizes.
- **Do** state whether a change is saved on this phone, shared, rejected, or not applied.
- **Do** retain entered values after recoverable failures and show feedback beside the affected action.
- **Do** preserve captured report wording and expose correction relationships in human terms.
- **Do** verify keyboard, safe-area, focus, and accessibility behavior on the target native platform.

### Don't:
- **Don't** turn elapsed time or a person's report into verified physical household status.
- **Don't** animate a pending operation as though shared acceptance has occurred.
- **Don't** use color alone to explain status, failure, or selection.
- **Don't** add scores, streaks, decorative dashboards, or repeated raised cards to routine Home reporting.
- **Don't** treat sidecar web previews or synthetic fixtures as evidence of native iOS or real multi-phone acceptance.
