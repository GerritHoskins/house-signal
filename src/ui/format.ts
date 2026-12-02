import type { Activity, Card, OutboxEntry, ReportAction } from '../domain/types';
import { activeReports, freshness, nextLaundryAction, unresolvedConflicts } from '../domain/rules';

export function dateTime(value: string | null): string {
  if (!value) return 'Not yet synced';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Time unavailable';
}

export function elapsed(value: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(value)) / 60_000);
  if (!Number.isFinite(minutes)) return 'time unavailable';
  if (minutes < -1) return 'phone time is ahead';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

/** History uses the label captured with the report, never the editable card label. */
export function actionText(activity: Pick<Activity, 'action' | 'actionLabel'>): string {
  const originalLabel = typeof activity.actionLabel === 'string' && activity.actionLabel.trim()
    ? activity.actionLabel : 'Original report label unavailable';
  return ({ done: originalLabel, started: 'Laundry started', finished: 'Cycle finished', removed: 'Laundry removed', corrected: 'Report withdrawn', dismissed: 'Conflict dismissed' })[activity.action];
}

/** Cached JSON can predate immutable labels; never invent its subject from the current card. */
export function originalCardName(activity: Pick<Activity, 'cardName'>): string {
  return typeof activity.cardName === 'string' && activity.cardName.trim()
    ? activity.cardName : 'Original card name unavailable';
}

export function reportedCardName(activity: Pick<Activity, 'cardName'>, card: Pick<Card, 'name'>): string | null {
  if (typeof activity.cardName !== 'string' || !activity.cardName.trim()) return 'Original card name unavailable';
  const originalName = originalCardName(activity);
  return originalName !== card.name ? `Card name when reported: ${originalName}` : null;
}

export function nextReport(card: Card): { action: ReportAction; label: string } {
  if (card.kind !== 'laundry') return { action: 'done', label: card.actionLabel };
  const action = nextLaundryAction(card);
  return { action, label: action === 'finished' ? 'Report cycle finished' : action === 'removed' ? 'Report laundry removed' : 'Report laundry started' };
}

export function cardEntries(outbox: OutboxEntry[], cardId: string): OutboxEntry[] {
  return outbox.filter(({ operation }) => operation.kind === 'card.upsert' ? operation.payload.id === cardId : operation.payload.cardId === cardId);
}

/**
 * A report captures the card revision it was made against. A queued edit, or a queued laundry step,
 * changes that revision when shared, so a report made on top of it would be rejected for good.
 */
export function reportBlock(card: Pick<Card, 'id' | 'kind'>, outbox: OutboxEntry[]): string | null {
  const waiting = cardEntries(outbox, card.id).filter(entry => entry.status === 'pending');
  if (card.kind === 'laundry' && waiting.length) return 'Share the pending laundry change before recording the next step.';
  if (waiting.some(entry => entry.operation.kind === 'card.upsert')) return 'Share the pending card change before recording a report.';
  return null;
}

/** A readable summary of captured wording, without changing the stored report. */
export function reportWording(activity: Pick<Activity, 'action' | 'actionLabel'>): string {
  if (activity.action === 'started') return 'started';
  if (activity.action === 'finished') return 'cycle finished';
  if (activity.action === 'removed') return 'removed';
  return actionText(activity).replace(/^Report\s+/i, '');
}

export function clockDisagrees(activity: Pick<Activity, 'eventAt' | 'acceptedAt'>, now = Date.now()): boolean {
  const event = Date.parse(activity.eventAt);
  const accepted = Date.parse(activity.acceptedAt);
  return !Number.isFinite(event) || event > now + 60_000 || (Number.isFinite(accepted) && event > accepted + 60_000);
}

/** Links are resolved from the immutable history, never from the current card configuration. */
export function historyRelationship(activity: Activity, history: readonly Activity[]): string {
  if (activity.action !== 'corrected' && activity.action !== 'dismissed') {
    return `${activity.actorName} reported “${reportWording(activity)}”`;
  }
  const target = history.find(item => item.id === activity.targetId);
  const verb = activity.action === 'corrected' ? 'withdrew' : 'dismissed';
  const noun = activity.action === 'corrected' ? 'report' : 'attempt';
  return target ? `${activity.actorName} ${verb} ${target.actorName}’s “${reportWording(target)}” ${noun}`
    : `${activity.actorName} ${verb} an earlier ${noun}. Its details are unavailable.`;
}

export function operationName(entry: OutboxEntry): string {
  const operation = entry.operation;
  return operation.kind === 'report' ? 'Activity report'
    : operation.kind === 'correct' ? 'Report withdrawal'
      : operation.kind === 'resolve' ? 'Attempt dismissal'
        : operation.payload.expectedRevision === null ? 'Card creation' : 'Card edit';
}

export interface QueuePresentation { title: string; detail: string; subject: string | null; target: Activity | null }

/** Outbox copy must describe the specific local effect without projecting it into shared state. */
export function queuePresentation(entry: OutboxEntry, activities: readonly Activity[] = []): QueuePresentation {
  const { operation } = entry;
  const target = operation.kind === 'correct' || operation.kind === 'resolve'
    ? activities.find(item => item.id === operation.payload.targetId) ?? null : null;
  const subject = operation.kind === 'report' ? `${originalCardName(operation.payload)} · ${actionText(operation.payload)}`
    : operation.kind === 'card.upsert' ? `${operation.payload.name} · ${operation.payload.actionLabel}`
      : target ? `${originalCardName(target)} · ${actionText(target)} · ${target.actorName}` : null;
  if (entry.status !== 'pending') return {
    title: `${operationName(entry)} · ${entry.status === 'rejected' ? 'not shared' : 'not applied'}`,
    detail: entry.error || (entry.status === 'rejected' ? 'This change was rejected. Its original details stay on this phone.' : 'This attempt did not change the shared laundry cycle.'),
    subject, target,
  };
  if (operation.kind === 'correct') {
    const stillCounts = target?.status === 'accepted' && !activities.some(item => item.action === 'corrected' && item.status === 'accepted' && item.targetId === target.id);
    return { title: 'Withdrawal saved on this phone', subject, target,
      detail: stillCounts ? 'Not shared yet. The original report still counts until the withdrawal is accepted.' : 'Not shared yet. This phone-only withdrawal has not changed shared history.' };
  }
  if (operation.kind === 'resolve') return { title: 'Dismissal saved on this phone', subject, target,
    detail: 'Not shared yet. The attempted report stays visible and the shared laundry cycle is unchanged.' };
  if (operation.kind === 'card.upsert') return {
    title: operation.payload.expectedRevision === null ? 'Card saved on this phone' : 'Card changes saved on this phone', subject, target,
    detail: operation.payload.expectedRevision === null ? 'Not shared yet. No activity was recorded. Reporting opens after sharing.'
      : 'Not shared yet. The shared card stays unchanged, and earlier reports keep their wording.',
  };
  return { title: 'Report saved on this phone', subject, target, detail: 'Not shared yet. The last shared report is unchanged.' };
}

/**
 * Groups history by card in one pass, so a card's state costs its own history and not the
 * household's. A withdrawal or dismissal filed under another card is also listed with its
 * target's card, which keeps `reportState` on a group equal to `reportState` on everything.
 */
export function activitiesByCard(activities: readonly Activity[]): Map<string, Activity[]> {
  const groups = new Map<string, Activity[]>();
  const cardOf = new Map<string, string>();
  const add = (cardId: string, activity: Activity) => {
    const group = groups.get(cardId);
    if (group) group.push(activity); else groups.set(cardId, [activity]);
  };
  for (const activity of activities) { cardOf.set(activity.id, activity.cardId); add(activity.cardId, activity); }
  for (const activity of activities) {
    if (activity.targetId === null || activity.status !== 'accepted') continue;
    if (activity.action !== 'corrected' && activity.action !== 'dismissed') continue;
    const owner = cardOf.get(activity.targetId);
    if (owner !== undefined && owner !== activity.cardId) add(owner, activity);
  }
  return groups;
}

export function reportState(card: Card, activities: Activity[], now = Date.now()) {
  const history = activities.filter(a => a.cardId === card.id).sort((a, b) => b.revision - a.revision || b.id.localeCompare(a.id));
  const corrected = new Set(history.filter(a => a.action === 'corrected' && a.status === 'accepted').map(a => a.targetId));
  const dismissed = new Set(history.filter(a => a.action === 'dismissed' && a.status === 'accepted').map(a => a.targetId));
  const reports = activeReports(activities, card.id);
  const last = reports[0] ?? null;
  const conflicts = unresolvedConflicts(activities, card.id);
  const fresh = freshness(card, activities, now);
  const old = fresh.state === 'outdated';
  return { history, corrected, dismissed, reports, last, conflicts, old, fresh };
}
