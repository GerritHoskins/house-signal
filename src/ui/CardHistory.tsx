import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import type { Activity, Card } from '../domain/types';
import { Body, Button, Caption, Heading, Panel, Tag, styles } from './components';
import { actionText, cardEntries, dateTime, originalCardName, reportedCardName, reportState } from './format';
import { QueueEntry } from './Dashboard';
import type { HouseSignalViewProps } from './types';

export function CardHistory(props: HouseSignalViewProps & { card: Card; onClose(): void; onEdit(): void }) {
  const [visible, setVisible] = useState(20);
  const { card } = props;
  const state = reportState(card, props.local.snapshot?.activities ?? []);
  const knownOperations = new Set(state.history.map(a => a.operationId));
  const queued = cardEntries(props.local.outbox, card.id).filter(e => !knownOperations.has(e.operation.id));
  const lastReport = state.reports[0];
  const hasPending = queued.some(e => e.status === 'pending');
  const confirmCorrection = (activity: Activity) => Alert.alert('Withdraw this report?', `${originalCardName(activity)}: ${actionText(activity)} by ${activity.actorName}, ${dateTime(activity.eventAt)}.\n\nThe original stays in history, marked as withdrawn with your name. It will no longer count toward the card’s last report.`, [
    { text: 'Cancel', style: 'cancel' }, { text: 'Withdraw report', onPress: () => { void props.onCorrect(card, activity).catch(() => undefined); } },
  ]);
  const confirmResolve = (activity: Activity) => Alert.alert('Dismiss this conflicting attempt?', 'This attempted transition will stay visible as dismissed. It will not change the laundry cycle. If the activity happened, make a new report from the current card after syncing.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Dismiss conflict', onPress: () => { void props.onResolve(card, activity).catch(() => undefined); } },
  ]);
  return <>
    <Button title="Back to dashboard" tone="quiet" onPress={props.onClose} />
    <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>{card.name}</Text><Body>Reports, corrections, and the space in between.</Body></View>
    <Button title="Edit card" tone="secondary" disabled={props.busy} onPress={props.onEdit} />
    {queued.length ? <Panel><Heading>On this phone</Heading>{queued.map(entry => <QueueEntry key={entry.operation.id} entry={entry} card={card} />)}</Panel> : null}
    <Heading>Household history</Heading>
    <Caption>Newest accepted change first. Report time comes from the reporting phone; shared time comes from the household service.</Caption>
    {card.kind === 'laundry' ? <Caption>Withdraw laundry reports from the latest transition backwards so later reports remain meaningful.</Caption> : null}
    {state.history.length === 0 ? <Panel><Heading>No shared reports yet</Heading><Body>Pending changes appear above until they have been shared.</Body></Panel> : null}
    {state.history.slice(0, visible).map(activity => {
      const corrected = state.corrected.has(activity.id);
      const dismissed = state.dismissed.has(activity.id);
      const correction = activity.action === 'corrected' || activity.action === 'dismissed';
      const target = activity.targetId ? state.history.find(a => a.id === activity.targetId) : null;
      const canCorrect = activity.status === 'accepted' && !correction && !corrected && (card.kind !== 'laundry' || lastReport?.id === activity.id);
      const canResolve = activity.status === 'conflict' && !dismissed;
      return <Panel key={activity.id}>
        <Tag text={dismissed ? 'Conflict dismissed' : corrected ? 'Withdrawn by a correction' : activity.status === 'conflict' ? 'Conflict — not applied to the cycle' : correction ? 'Accepted correction' : 'Accepted report'} warning={activity.status === 'conflict' && !dismissed} />
        <Heading>{actionText(activity)}</Heading>
        {reportedCardName(activity, card) ? <Caption>{reportedCardName(activity, card)}</Caption> : null}
        <Body>By {activity.actorName} · Human report</Body>
        <Caption>Reported: {dateTime(activity.eventAt)}{ '\n' }Shared: {dateTime(activity.acceptedAt)}</Caption>
        {activity.cycleId ? <Caption>Laundry cycle: {activity.cycleId.slice(0, 8)}</Caption> : null}
        {target ? <Body>{activity.action === 'corrected' ? 'Withdraws' : 'Dismisses'}: {originalCardName(target)} — {actionText(target)} by {target.actorName}, {dateTime(target.eventAt)}.</Body> : null}
        {activity.reason ? <Caption>{activity.reason}</Caption> : null}
        {canCorrect ? <Button title="Withdraw mistaken report" tone="quiet" disabled={props.busy || hasPending} onPress={() => confirmCorrection(activity)} /> : null}
        {canResolve ? <Button title="Resolve: dismiss this attempt" tone="secondary" disabled={props.busy || hasPending} onPress={() => confirmResolve(activity)} /> : null}
      </Panel>;
    })}
    {state.history.length > visible ? <Button title={`Show older history (${state.history.length - visible} remaining)`} tone="secondary" onPress={() => setVisible(value => value + 20)} /> : null}
  </>;
}
