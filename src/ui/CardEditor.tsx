import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { Card, CardKind, Preset } from '../domain/types';
import { suggestTemplates } from '../domain/templates';
import { Body, Button, Caption, Field, Heading, Panel, Tag, styles } from './components';
import type { CardDraft } from './types';

const presets: { label: string; preset: Preset; kind: CardKind; name: string; actionLabel: string }[] = [
  { label: 'Custom activity', preset: 'custom', kind: 'event', name: '', actionLabel: 'Report done' },
  { label: 'Plants', preset: 'plants', kind: 'last_done', name: 'Plants', actionLabel: 'Report watered' },
  { label: 'Laundry', preset: 'laundry', kind: 'laundry', name: 'Laundry', actionLabel: 'Report laundry' },
  { label: 'Trash / recycling', preset: 'trash', kind: 'event', name: 'Recycling', actionLabel: 'Report taken out' },
];

export function CardEditor({ card, busy, onSave, onClose }: {
  card: Card | null; busy: boolean; onSave(draft: CardDraft): Promise<void>; onClose(): void;
}) {
  const [name, setName] = useState(card?.name ?? '');
  const [kind, setKind] = useState<CardKind>(card?.kind ?? 'event');
  const [preset, setPreset] = useState<Preset>(card?.preset ?? 'custom');
  const [actionLabel, setActionLabel] = useState(card?.actionLabel ?? 'Report done');
  const [hours, setHours] = useState(card?.freshnessHours?.toString() ?? '');
  const [description, setDescription] = useState('');
  const [proposals, setProposals] = useState<Omit<CardDraft, 'id'>[] | null>(null);
  const [validation, setValidation] = useState<string | null>(null);
  const [draftRevision, setDraftRevision] = useState(0);

  const applyProposal = (proposal: Omit<CardDraft, 'id'>) => {
    setName(proposal.name); setKind(proposal.kind); setPreset(proposal.preset);
    setActionLabel(proposal.actionLabel); setHours(proposal.freshnessHours?.toString() ?? '');
    setProposals(null); setValidation(null);
    setDraftRevision(revision => revision + 1);
  };
  const save = async () => {
    const fresh = hours.trim() ? Number(hours.trim()) : null;
    if (!name.trim() || !actionLabel.trim()) { setValidation('Give the card a name and a clear report button.'); return; }
    if (fresh !== null && (!Number.isInteger(fresh) || fresh < 1 || fresh > 8760)) { setValidation('Choose a whole number from 1 to 8,760 hours, or leave the interval blank.'); return; }
    setValidation(null);
    try {
      await onSave({ ...(card ? { id: card.id } : {}), name: name.trim(), kind, preset, actionLabel: actionLabel.trim(), freshnessHours: fresh });
      onClose();
    } catch { /* controller displays error */ }
  };
  return <>
    <Button title="Back to household" tone="quiet" disabled={busy} onPress={onClose} />
    <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>{card ? 'Make it yours.' : 'A card for your home.'}</Text><Body>Choose what you want to report. Creating a card does not record an activity.</Body></View>
    {!card ? <Panel>
      <Heading>Start with a familiar activity</Heading>
      <View style={styles.row}>{presets.map(item => <Button key={item.preset} title={item.label} disabled={busy} selected={preset === item.preset}
        tone={preset === item.preset ? 'primary' : 'quiet'} onPress={() => applyProposal({ name: item.name, kind: item.kind, preset: item.preset, actionLabel: item.actionLabel, freshnessHours: null })} />)}</View>
    </Panel> : null}
    {!card ? <Panel>
      <Heading>Need a starting point?</Heading>
      <Body>Describe an activity for a local template suggestion. You choose whether to use it.</Body>
      <Field label="Activity to track" initialValue={description} onChangeText={setDescription} maxLength={160} editable={!busy} placeholder="For example, watering balcony plants" />
      <Button title="Suggest a card" tone="secondary" disabled={busy || !description.trim()} onPress={() => { setProposals(suggestTemplates(description)); }} />
      {proposals !== null && proposals.length === 0 ? <Caption>No supported template fits. Use a custom event or last-done card below.</Caption> : null}
      {proposals?.map((proposal, index) => <View key={`${proposal.preset}-${index}`} style={styles.stack}>
        <View style={styles.divider} /><Tag text="Suggestion — review before using" />
        <Heading>{proposal.name}</Heading><Body>{proposal.kind === 'last_done' ? 'Last-done report' : proposal.kind === 'laundry' ? 'Laundry lifecycle' : 'Event report'} · {proposal.actionLabel}</Body>
        <Button title={`Use ${proposal.name} as a starting point`} tone="secondary" disabled={busy} onPress={() => applyProposal(proposal)} />
      </View>)}
    </Panel> : null}
    <Panel key={draftRevision}>
      <Heading>Card details</Heading>
      <Field label="Card name" initialValue={name} onChangeText={setName} maxLength={80} editable={!busy} placeholder="For example, Balcony plants" />
      {preset === 'custom' && !card ? <>
        <Text style={styles.label}>What does this card record?</Text>
        <Button title="Event — each occurrence matters" tone={kind === 'event' ? 'primary' : 'quiet'} selected={kind === 'event'} disabled={busy} onPress={() => setKind('event')} />
        <Button title="Last done — when it was last reported" tone={kind === 'last_done' ? 'primary' : 'quiet'} selected={kind === 'last_done'} disabled={busy} onPress={() => setKind('last_done')} />
      </> : <Tag text={kind === 'laundry' ? 'Laundry lifecycle' : kind === 'last_done' ? 'Last-done reports' : 'Event reports'} />}
      {kind !== 'laundry' ? <Field label="Report button label" initialValue={actionLabel} onChangeText={setActionLabel} maxLength={40} editable={!busy} placeholder="Report watered" hint="A tap will record an explicit report with your name and the current time." /> : <Body>Each cycle has three reports: started, cycle finished, and removed. Time passing never moves it forward.</Body>}
      <Field label="Mark reports as old after (hours)" initialValue={hours} onChangeText={setHours} keyboardType="number-pad" maxLength={4} editable={!busy}
        placeholder="Optional, for example 72" hint="Your chosen interval only labels an old report. It does not send reminders or record activity." />
      {validation ? <Text accessibilityRole="alert" style={styles.errorText}>{validation}</Text> : null}
      <Button title={busy ? 'Saving…' : card ? 'Save card changes' : 'Confirm and create card'} disabled={busy} onPress={() => { void save(); }} />
      <Caption>Changes stay visibly pending until they are accepted by the household.</Caption>
    </Panel>
  </>;
}
