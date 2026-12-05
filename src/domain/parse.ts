import type { Activity, CardKind, Invitation, Member, Operation, OperationResult, Phase, Preset, ReportAction, Snapshot } from './types';

/**
 * Checks for data that arrives from the server or from this phone's storage. Each parser returns
 * the value it was given, typed, or throws naming the first field that is wrong. Only fields the
 * app sorts, compares or branches on are checked: copies saved by earlier versions lack the
 * captured card name and button label, and the screens already allow for that.
 */
type Json = Record<string, unknown>;
const kinds: readonly CardKind[] = ['event', 'last_done', 'laundry'], presets: readonly Preset[] = ['custom', 'plants', 'trash', 'laundry'];
const phases: readonly Phase[] = ['idle', 'started', 'finished', 'removed'], reportActions: readonly ReportAction[] = ['done', 'started', 'finished', 'removed'];

function fail(where: string): never { throw new Error(`Unreadable data at ${where}.`); }
function object(value: unknown, where: string): Json {
  return typeof value === 'object' && value !== null ? value as Json : fail(where);
}
function list(value: unknown, where: string): unknown[] { return Array.isArray(value) ? value : fail(where); }
function text(source: Json, key: string, where: string): void { if (typeof source[key] !== 'string') fail(`${where}.${key}`); }
function textOrNull(source: Json, key: string, where: string): void { if (source[key] !== null && typeof source[key] !== 'string') fail(`${where}.${key}`); }
function whole(source: Json, key: string, where: string): void { if (!Number.isSafeInteger(source[key])) fail(`${where}.${key}`); }
function wholeOrNull(source: Json, key: string, where: string): void { if (source[key] !== null && !Number.isSafeInteger(source[key])) fail(`${where}.${key}`); }
function oneOf(source: Json, key: string, allowed: readonly string[], where: string): void {
  if (typeof source[key] !== 'string' || !allowed.includes(source[key])) fail(`${where}.${key}`);
}
function cardConfig(source: Json, where: string): void {
  text(source, 'id', where); text(source, 'name', where); text(source, 'actionLabel', where);
  oneOf(source, 'kind', kinds, where); oneOf(source, 'preset', presets, where); wholeOrNull(source, 'freshnessHours', where);
}

export function parseSnapshot(value: unknown): Snapshot {
  const snapshot = object(value, 'snapshot');
  const household = object(snapshot.household, 'household');
  text(household, 'id', 'household'); text(household, 'name', 'household'); text(household, 'ownerId', 'household'); whole(household, 'revision', 'household');
  whole(snapshot, 'cursor', 'snapshot'); text(snapshot, 'serverTime', 'snapshot');
  list(snapshot.members, 'members').forEach((item, index) => {
    const where = `members[${index}]`, member = object(item, where);
    text(member, 'id', where); text(member, 'displayName', where); oneOf(member, 'role', ['owner', 'member'] satisfies Member['role'][], where);
  });
  list(snapshot.cards, 'cards').forEach((item, index) => {
    const where = `cards[${index}]`, card = object(item, where);
    cardConfig(card, where); whole(card, 'revision', where); oneOf(card, 'phase', phases, where); textOrNull(card, 'cycleId', where);
  });
  list(snapshot.activities, 'activities').forEach((item, index) => {
    const where = `activities[${index}]`, activity = object(item, where);
    text(activity, 'id', where); text(activity, 'cardId', where); text(activity, 'eventAt', where); text(activity, 'acceptedAt', where);
    whole(activity, 'revision', where); textOrNull(activity, 'targetId', where);
    oneOf(activity, 'action', [...reportActions, 'corrected', 'dismissed'] satisfies Activity['action'][], where);
    oneOf(activity, 'status', ['accepted', 'conflict'] satisfies Activity['status'][], where);
  });
  return value as Snapshot;
}

export function parseOperation(value: unknown): Operation {
  const operation = object(value, 'operation');
  text(operation, 'id', 'operation'); text(operation, 'householdId', 'operation');
  oneOf(operation, 'kind', ['card.upsert', 'report', 'correct', 'resolve'] satisfies Operation['kind'][], 'operation');
  const where = 'operation.payload', payload = object(operation.payload, where);
  wholeOrNull(payload, 'expectedRevision', where);
  if (operation.kind === 'card.upsert') cardConfig(payload, where);
  else {
    text(payload, 'cardId', where); text(payload, 'eventAt', where);
    if (operation.kind === 'report') oneOf(payload, 'action', reportActions, where); else text(payload, 'targetId', where);
  }
  return value as Operation;
}

export function parseOperationResult(value: unknown): OperationResult {
  const result = object(value, 'acknowledgement');
  oneOf(result, 'status', ['accepted', 'rejected', 'conflict'] satisfies OperationResult['status'][], 'acknowledgement');
  text(result, 'operationId', 'acknowledgement'); textOrNull(result, 'reason', 'acknowledgement'); wholeOrNull(result, 'revision', 'acknowledgement');
  return value as OperationResult;
}

export function parseInvitation(value: unknown): Invitation {
  const invitation = object(value, 'invitation');
  text(invitation, 'id', 'invitation'); text(invitation, 'expiresAt', 'invitation');
  if (typeof invitation.token !== 'string' || !invitation.token) fail('invitation.token');
  return value as Invitation;
}

/** A household identifier returned by the service. */
export function parseId(value: unknown): string { return typeof value === 'string' && value ? value : fail('identifier'); }
export function parseOptionalId(value: unknown): string | null { return value === null || value === undefined ? null : parseId(value); }

/** The signed-in person remembered for reconnecting. */
export function parseIdentity(value: unknown): { userId: string; email: string } {
  if (typeof value !== 'object' || value === null) throw new Error('Saved identity is unavailable.');
  const { userId, email } = value as Json;
  if (typeof userId !== 'string' || typeof email !== 'string') throw new Error('Saved identity is unavailable.');
  return { userId, email };
}
