import React, { useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { Activity, Card } from '../domain/types';
import { canCorrect } from '../domain/rules';
import { Body, Button, Caption, CardSymbol, ConfirmDialog, Disclosure, Heading, ScreenTitle, Tag, colors, radius, styles } from './components';
import { actionText, cardEntries, clockDisagrees, dateTime, historyRelationship, originalCardName, reportedCardName, reportState, reportWording } from './format';
import { QueueEntry } from './Dashboard';
import type { HouseSignalViewProps } from './types';

export function CardHistory(props: HouseSignalViewProps & { card: Card; onClose(): void; onEdit(): void; editBlockedReason?: string; now?: number; focusKey?: string | null }) {
  const [visible, setVisible] = useState(20);
  const [confirmation, setConfirmation] = useState<{ kind: 'correct' | 'resolve'; activity: Activity } | null>(null);
  const { fontScale } = useWindowDimensions();
  const { card } = props;
  const now = props.now ?? Date.now();
  const activities = props.local.snapshot?.activities ?? [];
  const state = reportState(card, activities, now);
  const knownOperations = new Set(state.history.map(activity => activity.operationId));
  const queued = cardEntries(props.local.outbox, card.id).filter(entry => !knownOperations.has(entry.operation.id));
  const counting = new Set(state.reports.map(report => report.id)), open = new Set(state.conflicts.map(conflict => conflict.id));
  const hasPending = queued.some(entry => entry.status === 'pending');
  const actorName = props.local.snapshot?.members.find(member => member.id === props.session?.userId)?.displayName;
  const editReason = hasPending ? 'Share this card’s pending changes before editing its details.' : props.editBlockedReason;
  const original = confirmation?.activity;
  const confirmationMessage = original ? `“${reportWording(original)}” for ${originalCardName(original)}, reported by ${original.actorName} on ${dateTime(original.eventAt)}.\n\n${confirmation.kind === 'correct'
    ? 'The original stays in history. This saves a linked withdrawal on this phone; the report stops counting only after shared acceptance.'
    : 'The attempt stays in history. This saves a linked dismissal on this phone; it does not advance the shared laundry cycle or create a new activity report.'}` : '';
  return <>
    <Button title="Home" tone="quiet" onPress={props.onClose} accessibilityLabel="Back to Home" />
    <View style={historyStyles.titleRow}><CardSymbol preset={card.preset} kind={card.kind} size={48} /><ScreenTitle focusKey={props.focusKey} style={historyStyles.flexText}>{card.name}</ScreenTitle></View>
    <View style={historyStyles.snapshot}>
      <Text accessibilityRole="header" style={styles.label}>Last shared report</Text>
      <Text style={historyStyles.report}>{state.last ? `Reported ${reportWording(state.last)}` : 'No report yet'}</Text>
      <Caption>{state.last ? `${state.last.actorName} · ${dateTime(state.last.eventAt)}` : 'The current situation is unknown.'}</Caption>
      {state.last && clockDisagrees(state.last, now) ? <Caption>Phone time differs: reported {dateTime(state.last.eventAt)}; shared {dateTime(state.last.acceptedAt)}. Shown in shared order.</Caption> : null}
      {state.last && reportedCardName(state.last, card) ? <Caption>{reportedCardName(state.last, card)}</Caption> : null}
      {card.kind === 'laundry' ? <>
        <View style={[historyStyles.steps, fontScale > 1.1 && historyStyles.stepsStacked]}>
          {([{ phase: 'started', label: 'Started' }, { phase: 'finished', label: 'Cycle finished' }, { phase: 'removed', label: 'Removed' }] as const).map(step => <View key={step.phase} style={[historyStyles.step, card.phase === step.phase && historyStyles.currentStep]}>
            <Text style={[styles.caption, card.phase === step.phase && historyStyles.currentStepText]}>{step.label}{card.phase === step.phase ? ' · latest report' : ''}</Text>
          </View>)}
        </View>
        <Caption>A sequence of reports, not live machine status.</Caption>
      </> : null}
    </View>
    {queued.length ? <View style={styles.stack}><Heading>On this phone</Heading>{queued.map(entry => <QueueEntry key={entry.operation.id} entry={entry} card={card} activities={activities} actorName={actorName} />)}</View> : null}
    <View style={historyStyles.sectionHeading}><Heading>Shared history</Heading><Caption>Latest shared first. Original reports stay in history.</Caption></View>
    {state.history.length === 0 ? <Body>Your first shared report will appear here. Phone-only changes stay above until accepted.</Body> : null}
    <View style={historyStyles.history}>
      {state.history.slice(0, visible).map(activity => {
        const isCorrection = activity.action === 'corrected' || activity.action === 'dismissed';
        const corrected = activity.status === 'accepted' && !isCorrection && !counting.has(activity.id);
        const dismissed = activity.status === 'conflict' && !open.has(activity.id);
        const target = activity.targetId ? state.history.find(item => item.id === activity.targetId) : null;
        const correction = state.history.find(item => item.action === 'corrected' && item.status === 'accepted' && item.targetId === activity.id);
        const withdrawable = canCorrect(activity, activities, card), canResolve = open.has(activity.id);
        return <View key={activity.id} style={historyStyles.entry}>
          <Text accessibilityRole="header" style={historyStyles.entryHeading}>{historyRelationship(activity, state.history)}</Text>
          {activity.status === 'conflict' ? <Tag text={dismissed ? 'Dismissed' : 'Not applied'} warning={!dismissed} /> : corrected ? <Tag text="Withdrawn" /> : null}
          <Caption>{activity.action === 'corrected' ? 'Withdrawal recorded' : activity.action === 'dismissed' ? 'Dismissal recorded' : 'Reported'} {dateTime(activity.eventAt)}</Caption>
          {target ? <Caption>Original report: {target.actorName} · {dateTime(target.eventAt)}</Caption> : null}
          {clockDisagrees(activity, now) ? <Caption>Phone time differs: reported {dateTime(activity.eventAt)}; shared {dateTime(activity.acceptedAt)}. Shown in shared order.</Caption> : null}
          {activity.reason ? <Body>{activity.reason}</Body> : null}
          {corrected && correction ? <Caption>Withdrawn by {correction.actorName} on {dateTime(correction.eventAt)}. The original stays here.</Caption> : null}
          {dismissed ? <Caption>The attempt stays here. Dismissing it did not advance the cycle.</Caption> : null}
          <Disclosure title="Record details">
            <Caption>Captured card name</Caption><Body>{originalCardName(activity)}</Body>
            <Caption>Captured button label</Caption><Body>{actionText({ action: 'done', actionLabel: activity.actionLabel })}</Body>
            <Caption>Reported on the phone: {dateTime(activity.eventAt)}</Caption>
            <Caption>Shared: {dateTime(activity.acceptedAt)}</Caption>
            {isCorrection ? <Caption>This audit record cannot itself be withdrawn. Earlier records keep their captured wording.</Caption> : null}
            {target ? <Body>{activity.action === 'corrected' ? 'Withdraws' : 'Dismisses'} {originalCardName(target)} · {actionText(target)} · {target.actorName}.</Body> : isCorrection ? <Caption>The linked original report’s details are unavailable in this copy. Its saved reference is retained.</Caption> : null}
          </Disclosure>
          {withdrawable ? <Button title="Withdraw report" tone="quiet" disabled={props.busy || hasPending} onPress={() => setConfirmation({ kind: 'correct', activity })} /> : null}
          {canResolve ? <Button title="Dismiss attempt" tone="quiet" disabled={props.busy || hasPending} onPress={() => setConfirmation({ kind: 'resolve', activity })} /> : null}
        </View>;
      })}
    </View>
    {state.history.length > visible ? <Button title={`Show older history (${state.history.length - visible} remaining)`} tone="secondary" onPress={() => setVisible(value => value + 20)} /> : null}
    {hasPending ? <Caption>Share this card’s pending changes before correcting a report or dismissing an attempt.</Caption> : null}
    {card.kind === 'laundry' ? <Caption>Laundry reports can be withdrawn only from the latest effective step backward.</Caption> : null}
    <View style={historyStyles.edit}>
      <Button title="Edit card details" tone="quiet" disabled={props.busy || !!editReason} onPress={props.onEdit} />
      <Caption>{editReason || 'Editing the card will never rename earlier reports.'}</Caption>
    </View>
    <ConfirmDialog visible={!!confirmation} title={confirmation?.kind === 'correct' ? 'Withdraw this report?' : 'Dismiss this attempt?'} message={confirmationMessage}
      confirmLabel={confirmation?.kind === 'correct' ? 'Save withdrawal on this phone' : 'Save dismissal on this phone'} cancelLabel="Keep it as it is" busy={props.busy}
      onCancel={() => setConfirmation(null)} onConfirm={async () => {
        if (!confirmation) return;
        if (confirmation.kind === 'correct') await props.onCorrect(card, confirmation.activity);
        else await props.onResolve(card, confirmation.activity);
      }} />
  </>;
}

const historyStyles = StyleSheet.create({
  titleRow: { flexDirection: 'row', gap: 12, alignItems: 'center' }, flexText: { flex: 1, minWidth: 0 },
  snapshot: { gap: 8 }, report: { fontSize: 16, lineHeight: 24, fontWeight: '600', color: colors.ink },
  steps: { flexDirection: 'row', gap: 8, marginTop: 8 }, stepsStacked: { flexDirection: 'column' },
  step: { flex: 1, minWidth: 0, borderRadius: radius.field, padding: 10, backgroundColor: colors.paper },
  currentStep: { backgroundColor: colors.primarySoft }, currentStepText: { color: colors.primary, fontWeight: '600' },
  sectionHeading: { gap: 6, marginTop: 8 }, history: { gap: 0 },
  entry: { gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 20 },
  entryHeading: { color: colors.ink, fontSize: 16, lineHeight: 24, fontWeight: '600' },
  edit: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 20, gap: 8 },
});
