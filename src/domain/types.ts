export type CardKind = 'event' | 'last_done' | 'laundry';
export type Preset = 'custom' | 'plants' | 'trash' | 'laundry';
export type Phase = 'idle' | 'started' | 'finished' | 'removed';
export type ReportAction = 'done' | 'started' | 'finished' | 'removed';
export interface CardConfig {
  id: string;
  name: string;
  kind: CardKind;
  preset: Preset;
  actionLabel: string;
  freshnessHours: number | null;
}
export interface Card extends CardConfig {
  householdId: string;
  revision: number;
  cycleId: string | null;
  phase: Phase;
}
export interface Activity {
  id: string;
  operationId: string;
  householdId: string;
  cardId: string;
  cardName: string;
  actorId: string | null;
  actorName: string;
  action: ReportAction | 'corrected' | 'dismissed';
  actionLabel: string;
  source: 'human';
  eventAt: string;
  acceptedAt: string;
  revision: number;
  cycleId: string | null;
  targetId: string | null;
  status: 'accepted' | 'conflict';
  reason: string | null;
}
export interface Member { id: string; displayName: string; role: 'owner' | 'member' }
export interface Household { id: string; name: string; ownerId: string; revision: number }
export interface Snapshot {
  household: Household;
  members: Member[];
  cards: Card[];
  activities: Activity[];
  cursor: number;
  serverTime: string;
}
interface OperationBase { id: string; householdId: string }
export type Operation = OperationBase & (
  | { kind: 'card.upsert'; payload: CardConfig & { expectedRevision: number | null } }
  | { kind: 'report'; payload: { cardId: string; cardName: string; action: ReportAction; actionLabel: string; eventAt: string; cycleId: string | null; expectedRevision: number | null } }
  | { kind: 'correct' | 'resolve'; payload: { cardId: string; targetId: string; eventAt: string; expectedRevision: number | null } }
);
export interface OperationResult {
  status: 'accepted' | 'rejected' | 'conflict';
  operationId: string;
  reason: string | null;
  revision: number | null;
}
export interface OutboxEntry {
  operation: Operation;
  status: 'pending' | 'rejected' | 'conflict';
  error: string | null;
  createdAt: string;
}
export interface LocalState {
  snapshot: Snapshot | null;
  outbox: OutboxEntry[];
  lastSyncedAt: string | null;
  accessRevoked: boolean;
}
export interface Invitation { id: string; token: string; expiresAt: string }
