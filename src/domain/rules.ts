import type { Activity, Card, CardConfig, ReportAction } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateCardConfig(config: CardConfig): CardConfig {
  if (!config || !UUID.test(config.id)) throw new Error('A card needs a valid identifier.');
  if (typeof config.name !== 'string' || !config.name.trim() || config.name.trim().length > 80)
    throw new Error('Use a card name between 1 and 80 characters.');
  if (typeof config.actionLabel !== 'string' || !config.actionLabel.trim() || config.actionLabel.trim().length > 40)
    throw new Error('Use an action label between 1 and 40 characters.');
  if (!['event', 'last_done', 'laundry'].includes(config.kind)) throw new Error('Unsupported card kind.');
  if (!['custom', 'plants', 'trash', 'laundry'].includes(config.preset)) throw new Error('Unsupported preset.');
  if ((config.preset === 'laundry') !== (config.kind === 'laundry') ||
      (config.preset === 'plants' && config.kind !== 'last_done') ||
      (config.preset === 'trash' && config.kind !== 'event'))
    throw new Error('The preset must use its supported card kind.');
  if (config.freshnessHours !== null && (!Number.isInteger(config.freshnessHours) ||
      config.freshnessHours < 1 || config.freshnessHours > 8760))
    throw new Error('Choose a freshness interval from 1 to 8760 whole hours, or leave it blank.');
  return { ...config, name: config.name.trim(), actionLabel: config.actionLabel.trim() };
}

/** Acceptance order is stable across device clock changes. Event time is displayed separately. */
export function orderHistory(activities: readonly Activity[]): Activity[] {
  return [...activities].sort((a, b) => b.revision - a.revision || b.id.localeCompare(a.id));
}

export function activeReports(activities: readonly Activity[], cardId?: string): Activity[] {
  const corrected = new Set(activities.filter(a => a.status === 'accepted' && a.action === 'corrected')
    .map(a => a.targetId));
  return orderHistory(activities.filter(a => (!cardId || a.cardId === cardId) &&
    a.status === 'accepted' && a.action !== 'corrected' && a.action !== 'dismissed' && !corrected.has(a.id)));
}

export function latestReport(activities: readonly Activity[], cardId: string): Activity | null {
  return activeReports(activities, cardId)[0] ?? null;
}

export function unresolvedConflicts(activities: readonly Activity[], cardId?: string): Activity[] {
  const dismissed = new Set(activities.filter(a => a.status === 'accepted' && a.action === 'dismissed')
    .map(a => a.targetId));
  return orderHistory(activities.filter(a => a.status === 'conflict' && (!cardId || a.cardId === cardId) && !dismissed.has(a.id)));
}

export function historyPage(activities: readonly Activity[], cardId: string, offset = 0, limit = 25): Activity[] {
  const start = Math.max(0, Math.floor(offset));
  const count = Math.max(1, Math.min(100, Math.floor(limit)));
  return orderHistory(activities.filter(a => a.cardId === cardId)).slice(start, start + count);
}

export interface Freshness {
  state: 'unknown' | 'recent' | 'outdated' | 'clock-skew';
  ageMs: number | null;
  report: Activity | null;
  label: string;
}

export function freshness(card: Card, activities: readonly Activity[], nowMs = Date.now()): Freshness {
  const report = latestReport(activities, card.id);
  if (!report) return { state: 'unknown', ageMs: null, report: null, label: 'No report yet · current condition unknown' };
  const ageMs = nowMs - Date.parse(report.eventAt);
  if (!Number.isFinite(ageMs) || ageMs < -60_000)
    return { state: 'clock-skew', ageMs: null, report, label: 'Report time differs from this phone’s clock' };
  const boundedAge = Math.max(0, ageMs);
  const outdated = card.freshnessHours !== null && boundedAge >= card.freshnessHours * 3_600_000;
  return { state: outdated ? 'outdated' : 'recent', ageMs: boundedAge, report,
    label: outdated ? 'Older report · current condition unknown' : 'Last reported · not physically verified' };
}

export function nextLaundryAction(card: Card): ReportAction {
  if (card.kind !== 'laundry') return 'done';
  if (card.phase === 'started') return 'finished';
  if (card.phase === 'finished') return 'removed';
  return 'started';
}

export function canCorrect(activity: Activity, activities: readonly Activity[], card: Card): boolean {
  const active = activeReports(activities, card.id);
  return active.some(a => a.id === activity.id) && (card.kind !== 'laundry' || active[0]?.id === activity.id);
}
