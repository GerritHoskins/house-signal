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
