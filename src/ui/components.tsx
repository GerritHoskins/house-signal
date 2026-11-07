import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

export const colors = {
  canvas: '#F5F3EC', paper: '#FFFFFF', ink: '#183A36', muted: '#536B64',
  primary: '#17665B', primarySoft: '#E4F1E9', line: '#D8DFD8',
  warning: '#755019', warningSoft: '#FFF2D8', danger: '#9C3430', dangerSoft: '#FCEAE5',
};

export function Button({ title, onPress, disabled = false, selected, tone = 'primary', accessibilityLabel }: {
  title: string; onPress(): void; disabled?: boolean; selected?: boolean;
  tone?: 'primary' | 'secondary' | 'danger' | 'quiet'; accessibilityLabel?: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title}
    accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, styles[tone], disabled && styles.disabled, pressed && !disabled && styles.pressed]}>
    <Text style={[styles.buttonText, tone === 'primary' && styles.primaryText, tone === 'danger' && styles.dangerText]}>{title}{selected ? '\nSelected' : ''}</Text>
  </Pressable>;
}

export function Field({ label, hint, initialValue, ...props }: Omit<TextInputProps, 'value' | 'defaultValue'> & {
  label: string; hint?: string; initialValue: string;
}) {
  // Native owns live edits; change the field's key when replacing its draft.
  const [defaultValue] = useState(initialValue);
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} accessibilityHint={hint} placeholderTextColor={colors.muted}
      {...props} defaultValue={defaultValue} style={[styles.input, props.multiline && styles.multiline, props.style]} />
    {hint ? <Text style={styles.caption}>{hint}</Text> : null}
  </View>;
}

export function Tag({ text, warning = false }: { text: string; warning?: boolean }) {
  return <View style={[styles.tag, warning && styles.warningTag]}><Text style={[styles.tagText, warning && styles.warningText]}>{text}</Text></View>;
}

export function Panel({ children }: React.PropsWithChildren) { return <View style={styles.panel}>{children}</View>; }
export function Heading({ children }: React.PropsWithChildren) { return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>; }
export function Body({ children }: React.PropsWithChildren) { return <Text style={styles.body}>{children}</Text>; }
export function Caption({ children }: React.PropsWithChildren) { return <Text style={styles.caption}>{children}</Text>; }

export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: 20, paddingBottom: 36, gap: 20, width: '100%', maxWidth: 680, alignSelf: 'center' },
  header: { gap: 5 },
  brand: { fontSize: 14, fontWeight: '800', letterSpacing: 2, color: colors.primary },
  title: { fontSize: 32, lineHeight: 39, fontWeight: '700', color: colors.ink, letterSpacing: -0.7 },
  heading: { fontSize: 21, fontWeight: '700', lineHeight: 28, color: colors.ink },
  body: { color: colors.ink, fontSize: 16, lineHeight: 24 },
  caption: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  label: { color: colors.ink, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  panel: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: 20, padding: 20, gap: 14 },
  field: { gap: 7 },
  input: { borderColor: colors.line, borderWidth: 1.5, borderRadius: 12, minHeight: 52, paddingHorizontal: 14, paddingVertical: 12, color: colors.ink, backgroundColor: '#FBFCF9', fontSize: 16 },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  button: { minHeight: 50, borderRadius: 12, paddingHorizontal: 17, paddingVertical: 13, justifyContent: 'center', alignItems: 'center', borderWidth: 1 },
  buttonText: { color: colors.primary, textAlign: 'center', fontSize: 16, fontWeight: '700', lineHeight: 23 },
  primary: { backgroundColor: colors.primary, borderColor: colors.primary },
  primaryText: { color: '#FFFFFF' },
  secondary: { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft },
  quiet: { backgroundColor: 'transparent', borderColor: colors.line },
  danger: { backgroundColor: colors.dangerSoft, borderColor: colors.dangerSoft },
  dangerText: { color: colors.danger },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.75 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
  spread: { flexDirection: 'row', gap: 12, justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'center' },
  stack: { gap: 12 },
  divider: { height: 1, backgroundColor: colors.line, marginVertical: 2 },
  tag: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.primarySoft, borderRadius: 8 },
  tagText: { fontSize: 12, lineHeight: 18, fontWeight: '700', color: colors.primary },
  warningTag: { backgroundColor: colors.warningSoft },
  warningText: { color: colors.warning },
  error: { backgroundColor: colors.dangerSoft, borderColor: '#EBC6BE' },
  errorText: { color: colors.danger, fontSize: 15, lineHeight: 23 },
  notice: { backgroundColor: colors.primarySoft },
  tabs: { flexDirection: 'row', gap: 8, padding: 5, backgroundColor: '#E9EDE5', borderRadius: 15 },
  tab: { flex: 1, minHeight: 48, justifyContent: 'center', alignItems: 'center', padding: 11, borderRadius: 11 },
  tabSelected: { backgroundColor: colors.paper },
  tabText: { color: colors.muted, fontSize: 15, fontWeight: '700' },
  tabTextSelected: { color: colors.primary },
  counter: { color: colors.primary, fontSize: 30, fontWeight: '700' },
  code: { color: colors.ink, fontSize: 17, lineHeight: 26, fontWeight: '600' },
});
