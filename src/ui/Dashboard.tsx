import React, { memo, useEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Activity, Card, OutboxEntry } from '../domain/types';
import { Body, Button, Caption, CardSymbol, ChangeFeedback, Disclosure, Heading, HouseArt, Icon, ScreenTitle, colors, serif, styles } from './components';
import { actionText, activitiesByCard, cardEntries, clockDisagrees, dateTime, elapsed, nextReport, originalCardName, queuePresentation, reportBlock, reportedCardName, reportState, reportWording } from './format';
import type { HouseSignalViewProps } from './types';

export function QueueEntry({ entry, activities = [], actorName, compact = false, now = Date.now() }: {
  entry: OutboxEntry; card?: Card; activities?: readonly Activity[]; actorName?: string; compact?: boolean; now?: number;
}) {
  const { operation } = entry;
  const copy = queuePresentation(entry, activities);
  const pending = entry.status === 'pending';
  const ink = pending ? localStyles.pendingText : localStyles.rejectedText;
  return <View style={[localStyles.queue, !compact && localStyles.queueDetailed]}>
    <Text style={[styles.label, ink]}>{copy.title}</Text>
    {copy.subject ? <Text style={[styles.body, ink]}>{copy.subject}</Text> : null}
    {operation.kind === 'report' ? <Text style={[styles.caption, ink]}>
      {actorName ? `${actorName} · ` : ''}{compact && pending ? elapsed(operation.payload.eventAt, now) : `Reported ${dateTime(operation.payload.eventAt)}`}
    </Text> : null}
    {!compact && (operation.kind === 'correct' || operation.kind === 'resolve') ? <Caption>Recorded {dateTime(operation.payload.eventAt)}</Caption> : null}
    <Text style={[styles.caption, ink]}>{copy.detail}</Text>
    {!compact || !pending ? <Caption>Saved on this phone {dateTime(entry.createdAt)}</Caption> : null}
    {operation.kind === 'report' && (!compact || !pending) ? <Disclosure title="Saved report details">
      <Caption>Captured card name: {originalCardName(operation.payload)}</Caption>
      <Caption>Captured button label: {actionText({ action: 'done', actionLabel: operation.payload.actionLabel })}</Caption>
      <Caption>Report action: {actionText(operation.payload)}</Caption>
    </Disclosure> : null}
    {operation.kind === 'card.upsert' ? <Disclosure title={pending && operation.payload.expectedRevision !== null ? 'See proposed changes' : 'Saved card details'}>
      <Caption>Name: {operation.payload.name}</Caption>
      <Caption>Report button: {operation.payload.actionLabel}</Caption>
      <Caption>Card type: {operation.payload.kind === 'laundry' ? 'Laundry cycle reports' : operation.payload.kind === 'last_done' ? 'Last-done report' : 'Event reports'}</Caption>
      <Caption>Older-report interval: {operation.payload.freshnessHours === null ? 'None chosen' : `${operation.payload.freshnessHours} hours`}</Caption>
    </Disclosure> : null}
    {(operation.kind === 'correct' || operation.kind === 'resolve') && !copy.target ? <Caption>The original report’s details are unavailable on this phone. The saved reference is retained.</Caption> : null}
    {!compact && copy.target ? <Caption>Original report: {copy.target.actorName} · {dateTime(copy.target.eventAt)}</Caption> : null}
  </View>;
}

type DashboardProps = HouseSignalViewProps & {
  onOpenCard(card: Card): void; onCreateCard(): void; now: number;
  /** False while another tab covers Home; the dashboard then keeps its last render. */
  active?: boolean;
  focusCardId?: string; retainedEditName?: string; onResumeEdit?(): void;
  /** Changes when the board becomes the current screen; see ScreenTitle. */
  focusKey?: string | null;
  onFocusCard?(heading: React.ElementRef<typeof Text>): void;
};
const sameProps = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]));
};

/** Renders only when shown and when one of its props changed, so editor keystrokes pass it by. */
export const Dashboard = memo(DashboardView, (previous, next) => next.active === false || sameProps(previous, next));

function DashboardView(props: DashboardProps) {
  const headingRefs = useRef(new Map<string, React.ElementRef<typeof Text>>());
  const focusedCard = useRef<string | null>(null);
  useEffect(() => {
    if (!props.focusCardId) { focusedCard.current = null; return; }
    if (focusedCard.current === props.focusCardId) return;
    const frame = requestAnimationFrame(() => {
      const heading = headingRefs.current.get(props.focusCardId!);
      const node = heading && findNodeHandle(heading);
      if (node && heading) { focusedCard.current = props.focusCardId!; props.onFocusCard?.(heading); AccessibilityInfo.setAccessibilityFocus(node); }
    });
    return () => cancelAnimationFrame(frame);
  }, [props.focusCardId, props.local.outbox, props.local.snapshot?.cards, props.onFocusCard]);
  const snapshot = props.local.snapshot;
  const history = useMemo(() => activitiesByCard(snapshot?.activities ?? []), [snapshot?.activities]);
  if (!snapshot) return null;
  const pending = props.local.outbox.filter(entry => entry.status === 'pending');
  const errors = props.local.outbox.filter(entry => entry.status !== 'pending');
  const actorName = snapshot.members.find(member => member.id === props.session?.userId)?.displayName;
  const newCards = props.local.outbox.filter(entry => {
    const operation = entry.operation;
    return operation.kind === 'card.upsert' && !snapshot.cards.some(card => card.id === operation.payload.id);
  });
  const copyLabel = props.sessionExpired || props.credentialFailure ? 'Saved copy · sign in to share' : !props.online ? 'Saved copy · offline' : props.syncing ? 'Syncing…' : 'Shared copy';
  const canSync = !props.busy && !props.syncing && props.online && !props.sessionExpired && !props.credentialFailure;
  return <>
    <View style={localStyles.headingRow}>
      <ScreenTitle focusKey={props.focusKey} style={localStyles.flexText}>{snapshot.household.name}</ScreenTitle>
      <View style={localStyles.avatars} accessible accessibilityLabel={snapshot.members.map(member => member.displayName).join(' and ')}>
        {snapshot.members.map((member, index) => <View key={member.id} style={[localStyles.avatar, index > 0 && localStyles.secondAvatar]}>
          <Text style={localStyles.initial} allowFontScaling={false}>{member.displayName.trim().slice(0, 1).toLocaleUpperCase()}</Text>
        </View>)}
      </View>
    </View>
    <View style={localStyles.syncLine}>
      <View style={localStyles.syncCopy}><Caption>{copyLabel}{props.local.lastSyncedAt ? ` · ${dateTime(props.local.lastSyncedAt)}` : ' · not synced yet'}</Caption></View>
      <Pressable accessibilityRole="button" accessibilityLabel={props.syncing ? 'Syncing household' : 'Sync household'} accessibilityState={{ disabled: !canSync }}
        disabled={!canSync} onPress={() => { void props.onSync().catch(() => undefined); }} style={({ pressed }) => [localStyles.syncButton, pressed && canSync && styles.pressed]}>
        <Text style={[localStyles.link, !canSync && localStyles.mutedLink]}>{props.syncing ? 'Syncing…' : 'Sync'}</Text>
      </Pressable>
    </View>
    {pending.length ? <Caption>{pending.length} {pending.length === 1 ? 'change is' : 'changes are'} saved on this phone, waiting to be shared.</Caption> : null}
    {errors.length ? <Text style={[styles.caption, localStyles.rejectedText]}>{errors.length} {errors.length === 1 ? 'change needs' : 'changes need'} attention. The original details remain below or in card history.</Text> : null}
    {props.retainedEditName && props.onResumeEdit ? <View style={localStyles.resume}><Button title={`Continue editing ${props.retainedEditName}`} tone="quiet" onPress={props.onResumeEdit} /><Caption>Your unfinished card edit is kept.</Caption></View> : null}
    {!snapshot.cards.length && !newCards.length ? <View style={localStyles.empty}>
      <HouseArt /><Heading>Add your first card</Heading>
      <Body>Plants, recycling, laundry. Choose one thing you would like to leave a useful report about.</Body>
      <Button title="Explore cards" onPress={props.onCreateCard} />
    </View> : null}
    <View style={localStyles.list}>
      {snapshot.cards.map((card, index) => {
        const state = reportState(card, history.get(card.id) ?? [], props.now);
        const entries = cardEntries(props.local.outbox, card.id);
        const waiting = entries.filter(entry => entry.status === 'pending');
        const rejected = entries.filter(entry => entry.status !== 'pending');
        const next = nextReport(card);
        const blocked = reportBlock(card, props.local.outbox);
        return <ChangeFeedback key={card.id} localKey={waiting.map(entry => entry.operation.id).join('|')} sharedKey={JSON.stringify([card.name, card.actionLabel, card.freshnessHours, card.phase, state.last?.id ?? ''])}><View style={[localStyles.card, index > 0 && localStyles.separated]}>
          <View style={localStyles.cardHeading}><CardSymbol preset={card.preset} kind={card.kind} size={40} />
            <Text ref={node => { if (node) headingRefs.current.set(card.id, node); else headingRefs.current.delete(card.id); }} accessibilityRole="header" style={localStyles.cardName}>{card.name}</Text>
          </View>
          <View style={localStyles.reportCopy}>
            <Text style={localStyles.report}>{state.last ? `Reported ${reportWording(state.last)}` : 'No report yet'}</Text>
            <Caption>{state.last ? `${state.last.actorName} · ${elapsed(state.last.eventAt, props.now)}` : 'The current situation is unknown.'}</Caption>
            {state.last && clockDisagrees(state.last, props.now) ? <Caption>Phone time differs: reported {dateTime(state.last.eventAt)}; shared {dateTime(state.last.acceptedAt)}. Shown in shared order.</Caption> : null}
            {state.last && reportedCardName(state.last, card) ? <Caption>{reportedCardName(state.last, card)}</Caption> : null}
            {state.old ? <Text style={localStyles.oldReport}>Older than your {card.freshnessHours}-hour interval; the situation now is unknown.</Text> : null}
          </View>
          {waiting.map(entry => <QueueEntry key={entry.operation.id} entry={entry} activities={snapshot.activities} actorName={actorName} compact now={props.now} />)}
          {rejected.map(entry => <QueueEntry key={entry.operation.id} entry={entry} activities={snapshot.activities} actorName={actorName} compact now={props.now} />)}
          {state.conflicts.length ? <Text style={[styles.caption, localStyles.warningText]}>{state.conflicts.length === 1 ? 'An attempted report was not applied.' : `${state.conflicts.length} attempted reports were not applied.`} Review card history.</Text> : null}
          <View style={localStyles.actions}>
            <View style={localStyles.reportAction}><Button title={next.label} tone="quiet" disabled={props.busy || blocked !== null} accessibilityLabel={`${next.label} for ${card.name}`} onPress={() => { void props.onReport(card, next.action).catch(() => undefined); }} /></View>
            <Pressable accessibilityRole="button" accessibilityLabel={`View ${card.name} history`} onPress={() => props.onOpenCard(card)} style={({ pressed }) => [localStyles.historyButton, pressed && styles.pressed]}><Icon name="history" size={22} color={colors.primary} /><Text style={localStyles.historyLabel}>History</Text></Pressable>
          </View>
          {blocked ? <Caption>{blocked}</Caption> : null}
        </View></ChangeFeedback>;
      })}
      {newCards.map(entry => {
        if (entry.operation.kind !== 'card.upsert') return null;
        const draft = entry.operation.payload;
        return <View key={entry.operation.id} style={[localStyles.card, localStyles.separated]}>
          <View style={localStyles.cardHeading}><CardSymbol preset={draft.preset} kind={draft.kind} size={40} />
            <Text ref={node => { if (node) headingRefs.current.set(draft.id, node); else headingRefs.current.delete(draft.id); }} accessibilityRole="header" style={localStyles.cardName}>{draft.name}</Text>
          </View>
          <QueueEntry entry={entry} activities={snapshot.activities} compact now={props.now} />
        </View>;
      })}
    </View>
    {snapshot.cards.length || newCards.length ? <Pressable accessibilityRole="button" accessibilityLabel="Add another card. Explore what you can record." onPress={props.onCreateCard} style={({ pressed }) => [localStyles.explore, pressed && styles.pressed]}>
      <Icon name="plus" color={colors.primary} size={24} /><View style={localStyles.flexText}><Text style={styles.label}>Add another card</Text><Caption>Explore what you can record.</Caption></View>
    </Pressable> : null}
  </>;
}

const localStyles = StyleSheet.create({
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 12 }, flexText: { flex: 1, minWidth: 0 },
  avatars: { flexDirection: 'row', alignItems: 'center' },
  avatar: { height: 28, width: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  secondAvatar: { marginLeft: -4, backgroundColor: colors.localSoft }, initial: { fontSize: 12, fontWeight: '600', color: colors.primary },
  syncLine: { flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 48, marginTop: -8 }, syncCopy: { flex: 1, minWidth: 0 },
  syncButton: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 },
  link: { fontSize: 14, color: colors.primary, textDecorationLine: 'underline' }, mutedLink: { color: colors.muted, textDecorationLine: 'none' },
  list: { gap: 0 }, card: { paddingVertical: 16, gap: 8 }, separated: { borderTopWidth: 1, borderTopColor: colors.line },
  cardHeading: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  cardName: { flex: 1, minWidth: 0, color: colors.ink, fontFamily: serif, fontSize: 20, lineHeight: 26, fontWeight: '400' },
  reportCopy: { gap: 3 }, report: { color: colors.ink, fontSize: 16, lineHeight: 23, fontWeight: '600' },
  oldReport: { fontSize: 14, lineHeight: 21, color: colors.warning, marginTop: 3 },
  // The history control drops below the report button when both do not fit on one line.
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }, reportAction: { flexGrow: 1, flexBasis: 160, minWidth: 0 },
  historyButton: { minHeight: 48, minWidth: 48, borderRadius: 12, flexDirection: 'row', gap: 6, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  historyLabel: { color: colors.primary, fontSize: 14, lineHeight: 21, fontWeight: '600' },
  queue: { gap: 5, marginTop: 4, paddingTop: 8 }, queueDetailed: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  pendingText: { color: colors.local }, rejectedText: { color: colors.danger }, warningText: { color: colors.warning },
  empty: { gap: 16, paddingVertical: 24 },
  explore: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.paper, borderRadius: 16, padding: 16, minHeight: 80 },
  resume: { gap: 6 },
});
