import type { Card, CardKind, Preset } from '../domain/types';
import { templateConfigs, type TemplateKey } from '../domain/templates';
import type { CardDraft } from './types';

/** A template's wording for the chooser. Its configuration comes from the domain catalog. */
export interface CardTemplate {
  key: string;
  label: string;
  description: string;
  about: string;
  config: Omit<CardDraft, 'id'>;
}

const templateCopy: readonly (Omit<CardTemplate, 'key' | 'config'> & { key: TemplateKey })[] = [
  { key: 'plants', label: 'Plants', description: 'A small note for the green things you share.', about: 'Keep the last watering report in view. You choose whether an older report needs a little more context.' },
  { key: 'laundry', label: 'Laundry', description: 'Follow the reports, from start to taken out.', about: 'Three deliberate reports: started, cycle finished, then removed. HouseSignal does not detect the washing machine.' },
  { key: 'trash', label: 'Recycling', description: 'Leave a little clarity about the bins.', about: 'Keep each report that someone took the recycling out. No schedules or reminders.' },
  { key: 'event', label: 'Custom event', description: 'A record each time something happens.', about: 'Keep separate reports of an activity you name. Each deliberate tap is its own report.' },
  { key: 'last_done', label: 'Custom last-done', description: 'The most recent report, easy to find.', about: 'Keep the latest report at a glance, with the full history behind it. An optional interval is always your choice.' },
];
export const cardTemplates: readonly CardTemplate[] = templateCopy.map(copy => ({ ...copy, config: templateConfigs[copy.key] }));

export interface EditorFields {
  name: string;
  kind: CardKind;
  preset: Preset;
  actionLabel: string;
  hours: string;
}

export interface EditorDraftState extends EditorFields {
  id?: string;
  mode: 'create' | 'edit';
  step: 'preview' | 'configure' | 'review';
  initial: EditorFields;
}

export type EditorField = 'name' | 'actionLabel' | 'hours';
export type EditorValidation = { valid: true; config: CardDraft } | { valid: false; field: EditorField; message: string };

export function makeEditorDraft(source: CardDraft, mode: 'create' | 'edit' = 'create'): EditorDraftState {
  const fields: EditorFields = { name: source.name, kind: source.kind, preset: source.preset, actionLabel: source.actionLabel, hours: source.freshnessHours?.toString() ?? '' };
  return { ...fields, ...(source.id ? { id: source.id } : {}), mode, step: mode === 'create' ? 'preview' : 'configure', initial: { ...fields } };
}

/** A tab switch retains the entire draft; only deliberate discard consults this comparison. */
export function editorDirty(draft: EditorDraftState): boolean {
  return draft.name !== draft.initial.name || draft.kind !== draft.initial.kind || draft.preset !== draft.initial.preset
    || draft.actionLabel !== draft.initial.actionLabel || draft.hours !== draft.initial.hours;
}

export function previousEditorStep(draft: EditorDraftState): EditorDraftState | null {
  if (draft.step === 'review') return { ...draft, step: 'configure' };
  if (draft.step === 'configure' && draft.mode === 'create') return { ...draft, step: 'preview' };
  return null;
}

export function validateEditor(draft: EditorDraftState, card?: Card | null): EditorValidation {
  const name = draft.name.trim();
  if (!name || name.length > 80) return { valid: false, field: 'name', message: 'Give the card a name between 1 and 80 characters.' };
  const actionLabel = draft.actionLabel.trim();
  if (!actionLabel || actionLabel.length > 40) return { valid: false, field: 'actionLabel', message: 'Use a report button label between 1 and 40 characters.' };
  const rawHours = draft.hours.trim();
  const hours = rawHours ? Number(rawHours) : null;
  if (rawHours && (!/^\d+$/.test(rawHours) || !Number.isInteger(hours) || hours! < 1 || hours! > 8760)) {
    return { valid: false, field: 'hours', message: 'Use 1–8,760 whole hours, or leave the interval blank.' };
  }
  return { valid: true, config: {
    ...(card?.id || draft.id ? { id: card?.id ?? draft.id } : {}), name,
    // The edit form must never change an existing card's type or template.
    kind: card?.kind ?? draft.kind, preset: card?.preset ?? draft.preset,
    actionLabel, freshnessHours: hours,
  } };
}

export function templateForDraft(draft: EditorDraftState): CardTemplate {
  return cardTemplates.find(template => template.config.preset === draft.preset && template.config.kind === draft.kind)
    ?? cardTemplates[3]!;
}

/** No callback can enqueue work before the explicit review confirmation. */
export async function saveReviewedDraft(draft: EditorDraftState, card: Card | null, onSave: (config: CardDraft) => Promise<void>): Promise<CardDraft> {
  if (draft.step !== 'review') throw new Error('Review the card before confirming it.');
  const result = validateEditor(draft, card);
  if (!result.valid) throw new Error(result.message);
  await onSave(result.config);
  return result.config;
}
