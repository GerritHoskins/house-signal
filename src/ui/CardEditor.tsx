import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import type { Card } from '../domain/types';
import { Body, Button, Caption, CardSymbol, ErrorText, Field, ScreenTitle, colors, radius, styles } from './components';
import { saveReviewedDraft, templateForDraft, validateEditor, type EditorDraftState, type EditorField } from './editorState';
import type { CardDraft } from './types';

export interface CardEditorProps {
  card: Card | null;
  draft: EditorDraftState;
  busy: boolean;
  /** Changes on every step; see ScreenTitle. */
  focusKey?: string | null;
  onChange(draft: EditorDraftState): void;
  onSave(draft: CardDraft): Promise<void>;
  onSaved(draft: CardDraft): void;
  onBack(): void;
  onCancel(): void;
}

export function CardEditor({ card, draft, busy, focusKey, onChange, onSave, onSaved, onBack, onCancel }: CardEditorProps) {
  const [validation, setValidation] = useState<{ field: EditorField; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveInFlight = useRef(false);
  const nameRef = useRef<TextInputInstance>(null);
  const actionRef = useRef<TextInputInstance>(null);
  const hoursRef = useRef<TextInputInstance>(null);
  const blocked = busy || saving;
  const template = templateForDraft(draft);
  const editing = draft.mode === 'edit';
  // Remount fields when a different draft replaces this one (native owns live text).
  const draftKey = `${draft.mode}-${draft.id ?? ''}-${draft.preset}-${draft.kind}`;
  const typeLabel = draft.kind === 'laundry' ? 'Laundry cycle reports' : draft.kind === 'last_done' ? 'Last-done report' : 'Event reports';
  const setField = (field: EditorField, value: string) => {
    onChange({ ...draft, [field]: value });
    if (validation?.field === field) setValidation(null);
  };
  const review = () => {
    const result = validateEditor(draft, card);
    if (!result.valid) {
      setValidation(result);
      ({ name: nameRef, actionLabel: actionRef, hours: hoursRef })[result.field].current?.focus();
      return;
    }
    setValidation(null);
    setSaveError(null);
    onChange({ ...draft, name: result.config.name, actionLabel: result.config.actionLabel, step: 'review' });
  };
  const confirm = async () => {
    if (saveInFlight.current || blocked) return;
    saveInFlight.current = true;
    setSaveError(null);
    setSaving(true);
    let savedSuccessfully = false;
    try {
      const saved = await saveReviewedDraft(draft, card, onSave);
      savedSuccessfully = true;
      onSaved(saved);
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : 'Your card could not be saved. Please try again.');
    }
    finally {
      // Keep a successful confirmation locked through the navigation render.
      // A failed durable write stays retryable with the same reviewed values.
      if (!savedSuccessfully) { saveInFlight.current = false; setSaving(false); }
    }
  };

  if (draft.step === 'preview') return <>
    <Button title="Back to Explore" tone="quiet" disabled={blocked} onPress={onBack} />
    <View style={editor.art}><CardSymbol preset={draft.preset} kind={draft.kind} size={110} /></View>
    <ScreenTitle focusKey={focusKey}>{draft.name}</ScreenTitle>
    <Body>{template.about}</Body>
    <View style={editor.example}>
      <Text style={styles.label}>An example report</Text>
      <Text style={styles.body}>“{draft.kind === 'laundry' ? 'Started' : draft.actionLabel.replace(/^Report\s+/i, '')} · reported by Sam”</Text>
      <Body>Shows what someone reported, who it was, and when. It never verifies the physical situation.</Body>
    </View>
    {draft.kind === 'laundry' ? <View style={editor.sequence}>
      <Text style={styles.label}>Started → Cycle finished → Removed</Text>
      <Caption>Each step needs its own deliberate report. A pending step must be shared before the next one.</Caption>
    </View> : null}
    <Button title="Make this card mine" disabled={blocked} onPress={() => onChange({ ...draft, step: 'configure' })} />
    <Caption>This starts a draft. No card or report is created yet.</Caption>
  </>;

  if (draft.step === 'review') return <>
    <Button title="Edit details" tone="quiet" disabled={blocked} onPress={onBack} />
    <ScreenTitle focusKey={focusKey}>{editing ? 'Review card changes' : 'Review your new card'}</ScreenTitle>
    <View style={editor.review}>
      <ReviewValue label="Card name" value={draft.name} />
      <ReviewValue label="Report action" value={draft.kind === 'laundry' ? 'Report started → Report cycle finished → Report removed' : draft.actionLabel} />
      <ReviewValue label="Card type" value={typeLabel} />
      <ReviewValue label="Older report interval" value={draft.hours.trim() ? `${Number(draft.hours)} hours` : 'None chosen'} />
    </View>
    <Body>{editing ? 'New details apply only after sharing. Existing reports keep the wording they had when recorded.'
      : 'Confirming adds the card to this phone’s queue. It becomes a shared card after acceptance.'}</Body>
    <View style={editor.note}><Body>No activity will be recorded by creating or editing this card.</Body></View>
    {saveError ? <View style={styles.stack}>
      <ErrorText message={saveError} />
      <Caption>Your reviewed details are kept. Try confirming again.</Caption>
    </View> : null}
    <Button title={saving ? 'Saving on this phone…' : editing ? 'Confirm card changes' : 'Confirm & add card'} disabled={blocked}
      onPress={() => { void confirm(); }} />
    <Button title="Keep editing" tone="quiet" disabled={blocked} onPress={onBack} />
  </>;

  return <>
    <Button title={editing ? 'Back to card history' : 'Back to preview'} tone="quiet" disabled={blocked} onPress={onBack} />
    <ScreenTitle focusKey={focusKey}>{editing ? 'Edit card details' : 'Set up your card'}</ScreenTitle>
    <Field key={`name-${draftKey}`} label="Card name" initialValue={draft.name} onChangeText={value => setField('name', value)} inputRef={nameRef}
      maxLength={80} editable={!blocked} placeholder="For example, Balcony plants" hint="Up to 80 characters."
      error={validation?.field === 'name' ? validation.message : undefined}
      returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => (draft.kind !== 'laundry' ? actionRef : hoursRef).current?.focus()} />
    {draft.kind !== 'laundry' ? <Field key={`action-${draftKey}`} label="Report button label" initialValue={draft.actionLabel}
      onChangeText={value => setField('actionLabel', value)} inputRef={actionRef} maxLength={40} editable={!blocked}
      hint="What a deliberate tap will record. Up to 40 characters."
      error={validation?.field === 'actionLabel' ? validation.message : undefined}
      returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => hoursRef.current?.focus()} /> : null}
    <Field key={`hours-${draftKey}`} label="Older report interval · optional" initialValue={draft.hours} onChangeText={value => setField('hours', value)} inputRef={hoursRef}
      keyboardType="number-pad" maxLength={4} editable={!blocked} placeholder="Leave blank, or enter hours"
      hint="Blank, or 1–8,760 whole hours. Adds context to older reports; it does not create reminders."
      error={validation?.field === 'hours' ? validation.message : undefined} returnKeyType="done" onSubmitEditing={review} />
    <View style={editor.note}>
      <Body>{draft.kind === 'laundry' ? 'Three explicit laundry reports.' : draft.kind === 'event' ? 'Each intentional report is kept separately.' : 'The latest accepted report appears on the board.'}</Body>
      {editing ? <Caption>Card type and preset stay unchanged. Earlier reports keep their captured wording.</Caption> : null}
    </View>
    <Button title="Review card" disabled={blocked} onPress={review} />
    <Button title="Cancel" tone="quiet" disabled={blocked} onPress={onCancel} />
  </>;
}

function ReviewValue({ label, value }: { label: string; value: string }) {
  return <View style={editor.reviewRow}><Caption>{label}</Caption><Text style={styles.body}>{value}</Text></View>;
}

const editor = StyleSheet.create({
  art: { minHeight: 180, backgroundColor: colors.primarySoft, borderRadius: radius.panel, alignItems: 'center', justifyContent: 'center', padding: 24 },
  example: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: radius.panel, padding: 18, gap: 10 },
  sequence: { gap: 10 },
  review: { gap: 18 },
  reviewRow: { gap: 5, minWidth: 0 },
  note: { backgroundColor: colors.primarySoft, borderRadius: radius.panel, padding: 18, gap: 8 },
});
