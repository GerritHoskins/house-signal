import type { CardConfig } from './types';

export type CardTemplate = Omit<CardConfig, 'id'>;

export const PRESETS: readonly CardTemplate[] = [
  { name: 'Laundry', kind: 'laundry', preset: 'laundry', actionLabel: 'Report started', freshnessHours: null },
  { name: 'Plants', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null },
  { name: 'Recycling', kind: 'event', preset: 'trash', actionLabel: 'Report taken out', freshnessHours: null },
];

/** Proposals only. No records, remote calls, interval guesses, or implicit card creation. */
export function suggestTemplates(description: string): CardTemplate[] {
  const text = description.trim().slice(0, 160);
  if (!text) return [];
  if (/\b(dog|pet|cat|feed|feeding|walk|medicine|medication|dose|door|lock|security|sensor)\b/i.test(text)) return [];
  if (/\b(laundry|washing|washer|clothes)\b/i.test(text)) return [{ ...PRESETS[0]! }];
  if (/\b(plant|plants|water|watered|watering)\b/i.test(text)) return [{ ...PRESETS[1]! }];
  if (/\b(trash|rubbish|garbage|recycling|bin)\b/i.test(text))
    return [{ ...PRESETS[2]!, name: /recycl/i.test(text) ? 'Recycling' : 'Trash' }];
  const name = text.slice(0, 80);
  return [
    { name, kind: 'event', preset: 'custom', actionLabel: 'Report done', freshnessHours: null },
    { name, kind: 'last_done', preset: 'custom', actionLabel: 'Report done', freshnessHours: null },
  ];
}
