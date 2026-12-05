import React, { useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { suggestTemplates } from '../domain/templates';
import { Body, Button, Caption, CardSymbol, Disclosure, Field, Heading, ScreenTitle, colors, radius, ripple, styles } from './components';
import { cardTemplates, type CardTemplate } from './editorState';

/** Cards with a fixed purpose come first; the two you name yourself follow under their own heading. */
const templateGroups = [
  { title: 'Ready-made cards', templates: cardTemplates.filter(template => template.config.preset !== 'custom') },
  { title: 'Make your own', templates: cardTemplates.filter(template => template.config.preset === 'custom') },
];
const noTemplate = 'No supported template fits. You can choose a custom event or last-done card above.';

export function Explore({ busy, onChoose, focusKey }: { busy: boolean; onChoose(template: CardTemplate): void; focusKey?: string | null }) {
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = width < 360 || fontScale > 1.2;
  const [description, setDescription] = useState('');
  const [suggestions, setSuggestions] = useState<CardTemplate[] | null>(null);
  const suggest = () => {
    const found = suggestTemplates(description).map((config, index) => {
      const template = cardTemplates.find(item => item.config.kind === config.kind && item.config.preset === config.preset) ?? cardTemplates[3]!;
      return { ...template, key: `suggestion-${index}`, label: config.name, config };
    });
    setSuggestions(found);
    // The results appear below the button, where a screen reader would not find them unprompted.
    AccessibilityInfo.announceForAccessibility(found.length === 0 ? noTemplate
      : `${found.length} ${found.length === 1 ? 'template' : 'templates'} suggested: ${[...new Set(found.map(template => template.label))].join(', ')}.`);
  };
  return <>
    <View style={styles.header}>
      <ScreenTitle focusKey={focusKey}>Choose a card</ScreenTitle>
      <Body>A few small ways to leave a useful note for each other.</Body>
    </View>
    {templateGroups.map(({ title, templates }) => <View key={title} style={styles.stack}><Heading>{title}</Heading><View style={explore.grid}>
      {templates.map((template, index) => <Pressable key={template.key} accessibilityRole="button"
        accessibilityLabel={`${template.label}. ${template.description}`} accessibilityState={{ disabled: busy }} disabled={busy}
        onPress={() => onChoose(template)} android_ripple={ripple}
        style={({ pressed }) => [explore.template, (singleColumn || (templates.length % 2 === 1 && index === templates.length - 1)) ? explore.full : explore.half,
          pressed && !busy && { backgroundColor: colors.primarySoft }, busy && styles.disabled]}>
        <CardSymbol preset={template.config.preset} kind={template.config.kind} size={52} />
        <Text style={[styles.heading, explore.templateName]}>{template.label}</Text>
        <Text style={styles.body}>{template.description}</Text>
        <Text style={explore.previewLabel}>Preview card</Text>
      </Pressable>)}
    </View></View>)}
    <Caption>Just looking? Nothing is added until you review and confirm your card.</Caption>
    <Disclosure title="Not sure where it fits?">
      <Body>A description can suggest a local template. No AI or network is used.</Body>
      <Field label="What would you like to record?" initialValue={description} onChangeText={setDescription} maxLength={160}
        editable={!busy} placeholder="For example, watering the balcony plants" returnKeyType="search" onSubmitEditing={() => { if (description.trim()) suggest(); }} />
      <Button title="Find a template" tone="secondary" disabled={busy || !description.trim()} onPress={suggest} />
      {suggestions?.length === 0 ? <Body>{noTemplate}</Body> : null}
      {suggestions?.map(template => <View key={template.key} style={explore.suggestion}>
        <Heading>{template.label}</Heading>
        <Body>{template.config.kind === 'laundry' ? 'Laundry cycle reports' : template.config.kind === 'last_done' ? 'Last-done reports' : 'Event reports'}</Body>
        <Caption>A suggestion only. Nothing has been added.</Caption>
        <Button title={`Preview ${template.label}`} tone="secondary" disabled={busy} onPress={() => onChoose(template)} />
      </View>)}
    </Disclosure>
  </>;
}

const explore = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  template: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: radius.panel,
    padding: 18, gap: 10, flexGrow: 1, minWidth: 0 },
  half: { flexBasis: '45%' },
  full: { flexBasis: '100%' },
  templateName: { fontSize: 22, lineHeight: 28 },
  previewLabel: { color: colors.primary, fontSize: 14, lineHeight: 21, fontWeight: '600', marginTop: 'auto', paddingTop: 4 },
  suggestion: { gap: 10, paddingTop: 16, borderTopColor: colors.line, borderTopWidth: 1 },
});
