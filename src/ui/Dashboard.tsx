import React from 'react';
import { Text, View } from 'react-native';
import type { Card, OutboxEntry } from '../domain/types';
import { Body, Button, Caption, Heading, Panel, Tag, styles } from './components';
import { actionText, cardEntries, dateTime, elapsed, nextReport, originalCardName, reportedCardName, reportState } from './format';
import type { HouseSignalViewProps } from './types';

export function QueueEntry({ entry, card }: { entry: OutboxEntry; card?: Card }) {
  const { operation } = entry;
  const text = operation.kind === 'card.upsert' ? `Card: ${operation.payload.name}`
    : operation.kind === 'report' ? `${originalCardName(operation.payload)}: ${actionText(operation.payload)}`
      : operation.kind === 'correct' ? 'Withdraw report' : 'Dismiss conflict';
  return <View style={styles.stack}>
    <Tag text={entry.status === 'pending' ? 'Pending — saved on this phone' : entry.status === 'rejected' ? 'Rejected — not shared' : 'Conflict — needs a decision'} warning={entry.status !== 'pending'} />
    <Text style={styles.label}>{text}</Text>
    <Caption>Queued {dateTime(entry.createdAt)}</Caption>
    {entry.error ? <Caption>{entry.error}</Caption> : null}
  </View>;
}

export function Dashboard(props: HouseSignalViewProps & { onOpenCard(card: Card): void; onCreateCard(): void; now: number }) {
  const snapshot = props.local.snapshot;
  if (!snapshot) return null;
  const pending = props.local.outbox.filter(e => e.status === 'pending');
  const errors = props.local.outbox.filter(e => e.status !== 'pending');
  const configQueue = props.local.outbox.filter(e => e.operation.kind === 'card.upsert');
  return <>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>A glance at home.</Text>
      <Body>{snapshot.household.name}</Body>
    </View>
    <Panel>
      <View style={styles.spread}><Tag text={props.sessionExpired ? 'Saved copy — sign in to sync' : props.online ? props.syncing ? 'Syncing…' : 'Connected' : 'Offline copy'} warning={!props.online || props.sessionExpired} />
        <Text style={styles.caption}>{snapshot.members.length} of 2 members</Text></View>
      <Caption>Last synced: {dateTime(props.local.lastSyncedAt)}{props.local.lastSyncedAt ? ` · ${elapsed(props.local.lastSyncedAt, props.now)}` : ''}</Caption>
      {pending.length ? <Body>{pending.length} {pending.length === 1 ? 'change is' : 'changes are'} saved on this phone and waiting to be shared.</Body> : <Caption>Reports below are the last accepted household snapshot.</Caption>}
      {errors.length ? <Body>{errors.length} {errors.length === 1 ? 'change needs' : 'changes need'} attention. Open the relevant card’s history for details.</Body> : null}
      <Button title={props.syncing ? 'Syncing…' : 'Sync now'} tone="secondary" disabled={props.busy || props.syncing || !props.online || props.sessionExpired} onPress={() => { void props.onSync().catch(() => undefined); }} />
    </Panel>
    <View style={styles.spread}><Heading>Your activity cards</Heading><Button title="Add card" tone="secondary" disabled={props.busy} onPress={props.onCreateCard} /></View>
    {snapshot.cards.length === 0 ? <Panel><Heading>A quiet starting point</Heading><Body>Add your first card for something you want to remember together — a custom activity, laundry, plants, or taking out recycling.</Body><Button title="Create the first card" disabled={props.busy} onPress={props.onCreateCard} /></Panel> : null}
    {snapshot.cards.map(card => {
      const state = reportState(card, snapshot.activities, props.now);
      const entries = cardEntries(props.local.outbox, card.id);
      const waiting = entries.filter(e => e.status === 'pending').length;
      const rejected = entries.filter(e => e.status === 'rejected').length;
      const next = nextReport(card);
      const pendingLaundry = card.kind === 'laundry' && waiting > 0;
      return <Panel key={card.id}>
        <View style={styles.spread}><Heading>{card.name}</Heading><Tag text={card.kind === 'laundry' ? 'Laundry' : card.kind === 'last_done' ? 'Last done' : 'Event'} /></View>
        {state.last ? <>
          <Text style={styles.body}>{actionText(state.last)}</Text>
          <Text style={styles.heading}>{elapsed(state.last.eventAt, props.now)}</Text>
          <Caption>Reported by {state.last.actorName}{'\n'}{dateTime(state.last.eventAt)}</Caption>
          {reportedCardName(state.last, card) ? <Caption>{reportedCardName(state.last, card)}</Caption> : null}
          {state.old ? <Tag text="Old report — current situation unknown" warning /> : state.fresh.state === 'clock-skew' ? <Tag text="Phone time differs — check report time" warning /> : <Caption>A person’s report, not a check of the current situation.</Caption>}
        </> : <><Body>No activity reported yet.</Body><Caption>This does not mean it has not happened.</Caption></>}
        {card.kind === 'laundry' ? <Caption>{card.phase === 'started' ? 'Cycle completion has not been reported.' : card.phase === 'finished' ? 'Removal has not been reported.' : card.phase === 'removed' ? 'Last cycle was reported removed.' : 'No active laundry cycle reported.'}</Caption> : null}
        {state.conflicts.length ? <Tag text={`${state.conflicts.length} unresolved ${state.conflicts.length === 1 ? 'conflict' : 'conflicts'}`} warning /> : null}
        {waiting ? <Tag text={`${waiting} pending ${waiting === 1 ? 'change' : 'changes'} on this phone`} /> : null}
        {rejected ? <Tag text={`${rejected} rejected ${rejected === 1 ? 'change' : 'changes'} — see history`} warning /> : null}
        <Button title={next.label} disabled={props.busy || pendingLaundry} accessibilityLabel={`${card.name}: ${next.label}`}
          onPress={() => { void props.onReport(card, next.action).catch(() => undefined); }} />
        {pendingLaundry ? <Caption>Share the pending laundry change before recording the next transition.</Caption> : null}
        <Button title="History & corrections" tone="quiet" accessibilityLabel={`History and corrections for ${card.name}`} onPress={() => props.onOpenCard(card)} />
      </Panel>;
    })}
    {configQueue.length ? <Panel><Heading>Card changes on this phone</Heading>{configQueue.map(entry => <QueueEntry key={entry.operation.id} entry={entry} />)}</Panel> : null}
    <Caption>HouseSignal remembers what was reported. It cannot tell you what physically happened.</Caption>
  </>;
}
