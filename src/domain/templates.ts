import type { CardConfig } from './types';

export type TemplateConfig = Omit<CardConfig, 'id'>;

/** The only catalog of card templates. The chooser adds its wording to these; suggestions copy them. */
export const templateConfigs = {
  plants: { name: 'Plants', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null },
  laundry: { name: 'Laundry', kind: 'laundry', preset: 'laundry', actionLabel: 'Report started', freshnessHours: null },
  trash: { name: 'Recycling', kind: 'event', preset: 'trash', actionLabel: 'Report taken out', freshnessHours: null },
  event: { name: 'Custom event', kind: 'event', preset: 'custom', actionLabel: 'Report done', freshnessHours: null },
  last_done: { name: 'Custom last-done', kind: 'last_done', preset: 'custom', actionLabel: 'Report done', freshnessHours: null },
} satisfies Record<string, TemplateConfig>;
export type TemplateKey = keyof typeof templateConfigs;

/** Proposals only. No records, remote calls, interval guesses, or implicit card creation. */
export function suggestTemplates(description: string): TemplateConfig[] {
  const text = description.trim().slice(0, 160);
  if (!text) return [];
  if (/\b(dog|pet|cat|feed|feeding|walk|medicine|medication|dose|door|lock|security|sensor)\b/i.test(text)) return [];
  if (/\b(laundry|washing|washer|clothes)\b/i.test(text)) return [{ ...templateConfigs.laundry }];
  if (/\b(plant|plants|water|watered|watering)\b/i.test(text)) return [{ ...templateConfigs.plants }];
  if (/\b(trash|rubbish|garbage|recycling|bin)\b/i.test(text))
    return [{ ...templateConfigs.trash, name: /recycl/i.test(text) ? 'Recycling' : 'Trash' }];
  const name = text.slice(0, 80);
  return [{ ...templateConfigs.event, name }, { ...templateConfigs.last_done, name }];
}
