import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, findNodeHandle, type ImageSourcePropType, type StyleProp, type TextInputProps, type TextStyle } from 'react-native';
import type { CardKind, Preset } from '../domain/types';

export const colors = {
  canvas: '#F5EFE3', paper: '#FFFBF4', ink: '#1E2B24', muted: '#56604F',
  primary: '#2E5B45', primaryPressed: '#204332', primarySoft: '#E2EAD6', line: '#E3D9C6', outline: '#8C8371',
  sunk: '#ECE5D6', local: '#9E4424', localSoft: '#F6E2D6',
  warning: '#7A4F00', warningSoft: '#FAEDCC', danger: '#8F3426', dangerSoft: '#F8E5DE', backdrop: '#1E2B2477',
};
export const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia' });
/** Layout tokens. Names and values are the ones in DESIGN.md. */
export const space = { small: 8, stack: 12, section: 16, page: 20, dialog: 24, pageBottom: 32 };
export const radius = { tag: 8, symbol: 10, field: 12, control: 14, panel: 16, modal: 20 };
export const type = {
  title: { fontFamily: serif, fontSize: 32, lineHeight: 39, fontWeight: '400', letterSpacing: -.5 },
  heading: { fontFamily: serif, fontSize: 22, lineHeight: 29, fontWeight: '400' },
  cardTitle: { fontFamily: serif, fontSize: 20, lineHeight: 26, fontWeight: '400' },
  body: { fontSize: 16, lineHeight: 24 }, label: { fontSize: 16, lineHeight: 23, fontWeight: '600' }, caption: { fontSize: 14, lineHeight: 21 },
} as const;
/** Android touch feedback for every Pressable; a filled control uses `filledRipple`. */
export const ripple = { color: colors.primarySoft }, filledRipple = { color: colors.primaryPressed };
const iconSources: Record<string, ImageSourcePropType> = {
  home: require('../../assets/design/home.png'), explore: require('../../assets/design/explore.png'),
  household: require('../../assets/design/people.png'), people: require('../../assets/design/people.png'),
  history: require('../../assets/design/history.png'), back: require('../../assets/design/back.png'),
  check: require('../../assets/design/check.png'), plus: require('../../assets/design/plus.png'),
  warning: require('../../assets/design/warning.png'), sync: require('../../assets/design/sync.png'),
  edit: require('../../assets/design/edit.png'), arrow: require('../../assets/design/arrow.png'),
};
const cardSources: Record<string, ImageSourcePropType> = {
  plants: require('../../assets/design/plants.png'), laundry: require('../../assets/design/laundry.png'),
  trash: require('../../assets/design/trash.png'), event: require('../../assets/design/event.png'), last_done: require('../../assets/design/last_done.png'),
};
export function Icon({ name, size = 22, color = colors.primary }: { name: string; size?: number; color?: string }) {
  return <Image accessible={false} importantForAccessibility="no" source={iconSources[name] ?? iconSources.plus} style={{ width: size, height: size, tintColor: color }} />;
}
export function CardSymbol({ preset = 'custom', kind = 'event', size = 40 }: { preset?: Preset; kind?: CardKind; size?: number }) {
  return <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: radius.symbol, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
    <Image source={cardSources[preset === 'custom' ? kind : preset] ?? cardSources.event} style={{ width: size * .86, height: size * .86 }} />
  </View>;
}
export function HouseArt() { return <Image accessible={false} importantForAccessibility="no" source={require('../../assets/design/house.png')} style={{ width: 160, height: 120, alignSelf: 'center' }} />; }
export function Button({ title, onPress, disabled = false, selected, tone = 'primary', accessibilityLabel }: {
  title: string; onPress(): void; disabled?: boolean; selected?: boolean; tone?: 'primary' | 'secondary' | 'danger' | 'quiet'; accessibilityLabel?: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress} android_ripple={tone === 'primary' ? filledRipple : ripple}
    style={({ pressed }) => [styles.button, styles[tone], disabled && styles.disabled, pressed && !disabled && (tone === 'primary' ? styles.pressedPrimary : styles.pressed)]}>
    <Text style={[styles.buttonText, tone === 'primary' && styles.primaryText, tone === 'danger' && styles.dangerText, disabled && styles.disabledText]}>{title}{selected ? ' · Selected' : ''}</Text>
  </Pressable>;
}
/**
 * An error that appears after an action. A live region that mounts together with its text is
 * not reliably read on Android, and iOS has no live regions, so the message is announced here.
 */
export function ErrorText({ message }: { message?: string | null }) {
  useEffect(() => { if (message) AccessibilityInfo.announceForAccessibility(message); }, [message]);
  return message ? <Text accessibilityRole="alert" style={styles.errorText}>{message}</Text> : null;
}
export function Field({ label, hint, error, inputRef, initialValue, ...props }: Omit<TextInputProps, 'value' | 'defaultValue'> & {
  label: string; initialValue: string; hint?: string; error?: string | null; inputRef?: React.Ref<React.ComponentRef<typeof TextInput>>;
}) {
  // Native owns live edits (controlled inputs reorder fast native typing);
  // onChangeText tracks form state. Change the field's key to replace its text.
  const [defaultValue] = useState(initialValue);
  // The input carries the label and hint for screen readers, so the visible copies are hidden from them.
  return <View style={styles.field}><Text accessible={false} importantForAccessibility="no" style={styles.label}>{label}</Text>
    <TextInput ref={inputRef} accessibilityLabel={label} accessibilityHint={[hint, error].filter(Boolean).join(' ')} placeholderTextColor={colors.muted} selectionColor={colors.primary}
      {...props} defaultValue={defaultValue} style={[styles.input, props.multiline && styles.multiline, error ? styles.invalidInput : null, props.style]} />
    {hint ? <Text accessible={false} importantForAccessibility="no" style={styles.caption}>{hint}</Text> : null}
    <ErrorText message={error} />
  </View>;
}
/** A member's initial: filled for the owner, outlined for the other adult. Decorative; the name is given beside it. */
export function Avatar({ name, owner, size = 40 }: { name: string; owner: boolean; size?: number }) {
  return <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }, !owner && styles.avatarOutlined]}>
    <Text allowFontScaling={false} style={[styles.avatarInitial, { fontSize: size * .4 }, !owner && styles.avatarInitialOutlined]}>{name.trim().slice(0, 1).toLocaleUpperCase()}</Text>
  </View>;
}
export function Tag({ text, warning = false }: { text: string; warning?: boolean }) { return <View style={[styles.tag, warning && styles.warningTag]}><Text style={[styles.tagText, warning && styles.warningText]}>{text}</Text></View>; }
export function Panel({ children }: React.PropsWithChildren) { return <View style={styles.panel}>{children}</View>; }
export function Section({ children }: React.PropsWithChildren) { return <View style={styles.section}>{children}</View>; }
export function Heading({ children }: React.PropsWithChildren) { return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>; }
export function Body({ children }: React.PropsWithChildren) { return <Text style={styles.body}>{children}</Text>; }
/**
 * A screen's title. Each new `focusKey` moves screen-reader focus here, so a screen that
 * replaced another is read from its top. Without a key, focus stays where it is.
 */
export function ScreenTitle({ focusKey, style, children }: React.PropsWithChildren<{ focusKey?: string | null; style?: StyleProp<TextStyle> }>) {
  const title = useRef<React.ComponentRef<typeof Text>>(null);
  useEffect(() => {
    if (focusKey == null) return;
    const frame = requestAnimationFrame(() => { const handle = findNodeHandle(title.current); if (handle) AccessibilityInfo.setAccessibilityFocus(handle); });
    return () => cancelAnimationFrame(frame);
  }, [focusKey]);
  return <Text ref={title} accessibilityRole="header" style={[styles.title, style]}>{children}</Text>;
}
/**
 * Feedback for the last action. It floats over the bottom of its parent, so it is visible
 * wherever the page is scrolled, and showing or dismissing it moves nothing underneath.
 * The screen that owns the message announces it.
 */
export function MessageBanner({ error, notice, onDismiss }: { error?: string | null; notice?: string | null; onDismiss(): void }) {
  if (!error && !notice) return null;
  return <View style={styles.bannerLayer}>
    <View style={[styles.panel, styles.banner, error ? styles.bannerError : styles.notice]}>
      {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : <Body>{notice}</Body>}
      <Button title="Dismiss message" tone="quiet" onPress={onDismiss} />
    </View>
  </View>;
}
export function Caption({ children }: React.PropsWithChildren) { return <Text style={styles.caption}>{children}</Text>; }
export function Disclosure({ title, initiallyOpen = false, children }: React.PropsWithChildren<{ title: string; initiallyOpen?: boolean }>) {
  const [open, setOpen] = useState(initiallyOpen);
  return <View style={{ gap: open ? 10 : 0 }}><Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} android_ripple={ripple}
    style={({ pressed }) => [{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }, pressed && styles.pressed]}>
    <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}><Icon name="arrow" size={16} /></View><Text style={[styles.label, { color: colors.primary, flex: 1 }]}>{title}</Text>
    </Pressable>{open ? <View style={styles.stack}>{children}</View> : null}</View>;
}
/** Mutation promises settle before dismissal; failure retains the decision and error. */
export function ConfirmDialog({ visible, title, message, confirmLabel, cancelLabel = 'Cancel', onConfirm, onCancel, danger = false, busy = false }: {
  visible: boolean; title: string; message: string; confirmLabel: string; cancelLabel?: string; onConfirm(): Promise<void>; onCancel(): void; danger?: boolean; busy?: boolean;
}) {
  const [submitting, setSubmitting] = useState(false), [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false), generation = useRef(0), heading = useRef<React.ComponentRef<typeof Text>>(null);
  useEffect(() => { generation.current++; setError(null); setSubmitting(false); inFlight.current = false; }, [visible, title]);
  useEffect(() => () => { generation.current++; }, []);
  const confirm = async () => {
    if (inFlight.current || busy) return;
    const current = generation.current; inFlight.current = true; setSubmitting(true); setError(null);
    let succeeded = false;
    try { await onConfirm(); succeeded = true; if (current === generation.current) onCancel(); }
    catch (failure) { if (current === generation.current) setError(failure instanceof Error ? failure.message : 'This could not be completed. Please try again.'); }
    finally { if (!succeeded && current === generation.current) { inFlight.current = false; setSubmitting(false); } }
  };
  const close = () => { if (!inFlight.current && !busy) onCancel(); };
  return <Modal visible={visible} transparent statusBarTranslucent animationType="fade" onRequestClose={close}
    onShow={() => { const handle = findNodeHandle(heading.current); if (handle) AccessibilityInfo.setAccessibilityFocus(handle); }}>
    <View style={styles.modalBackdrop}><View accessibilityViewIsModal onAccessibilityEscape={close} style={styles.modal}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.stack}>
      <Text ref={heading} accessibilityRole="header" style={styles.heading}>{title}</Text><Body>{message}</Body>
      <ErrorText message={error} />
      <Button title={submitting ? 'Working…' : confirmLabel} tone={danger ? 'danger' : 'primary'} disabled={busy || submitting} onPress={() => { void confirm(); }} />
      <Button title={cancelLabel} tone="quiet" disabled={busy || submitting} onPress={onCancel} />
    </ScrollView></View></View>
  </Modal>;
}
export function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => { let alive = true; void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReduced(value); }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced); return () => { alive = false; subscription.remove(); }; }, []);
  return reduced;
}
/** Navigation feedback never gates saving, input or focus. Initial render stays visible. */
export function MotionView({ transitionKey, nested = false, children }: React.PropsWithChildren<{ transitionKey: string; nested?: boolean }>) {
  const reduced = useReducedMotion(), opacity = useRef(new Animated.Value(1)).current, offset = useRef(new Animated.Value(0)).current, previous = useRef(transitionKey);
  useEffect(() => { opacity.stopAnimation(); offset.stopAnimation();
    if (previous.current === transitionKey) { opacity.setValue(1); offset.setValue(0); return; }
    previous.current = transitionKey; opacity.setValue(.65); offset.setValue(reduced || !nested ? 0 : 8);
    const animation = Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: reduced ? 80 : nested ? 200 : 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(offset, { toValue: 0, duration: reduced ? 0 : 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]); animation.start(); return () => { animation.stop(); opacity.setValue(1); offset.setValue(0); };
  }, [transitionKey, reduced, nested, opacity, offset]);
  return <Animated.View style={{ opacity, transform: [{ translateY: offset }], gap: 20 }}>{children}</Animated.View>;
}
/** A quiet cue follows new local work or a genuinely changed accepted snapshot. */
export function ChangeFeedback({ localKey, sharedKey, children }: React.PropsWithChildren<{ localKey: string; sharedKey: string }>) {
  const reduced = useReducedMotion(), opacity = useRef(new Animated.Value(0)).current;
  const previous = useRef({ localKey, sharedKey });
  const [accepted, setAccepted] = useState(false);
  useEffect(() => {
    const old = previous.current; previous.current = { localKey, sharedKey };
    const sharedChanged = sharedKey !== old.sharedKey;
    const oldIds = new Set(old.localKey.split('|'));
    const localAdded = localKey.split('|').some(id => id && !oldIds.has(id));
    opacity.stopAnimation(); opacity.setValue(0);
    if (!sharedChanged && !localAdded) return;
    setAccepted(sharedChanged); opacity.setValue(1);
    const animation = Animated.timing(opacity, { toValue: 0, duration: reduced ? 80 : sharedChanged ? 180 : 120, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start(); return () => { animation.stop(); opacity.setValue(0); };
  }, [localKey, sharedKey, reduced, opacity]);
  return <View><Animated.View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, { backgroundColor: accepted ? colors.primarySoft : colors.localSoft, opacity, borderRadius: radius.field }]} />{children}</View>;
}
export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.canvas }, content: { padding: space.page, paddingBottom: space.pageBottom, gap: space.page, width: '100%', maxWidth: 680, alignSelf: 'center', flexGrow: 1 },
  header: { gap: space.small }, brand: { fontSize: 18, fontWeight: '600', color: colors.primary },
  title: { ...type.title, color: colors.ink },
  heading: { ...type.heading, color: colors.ink }, body: { ...type.body, color: colors.ink, flexShrink: 1 },
  caption: { ...type.caption, color: colors.muted, flexShrink: 1 }, label: { ...type.label, color: colors.ink, flexShrink: 1 },
  panel: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: radius.panel, padding: 18, gap: 14 }, section: { gap: space.stack, paddingVertical: space.section, borderBottomColor: colors.line, borderBottomWidth: 1 },
  field: { gap: 7 }, input: { borderColor: colors.outline, borderWidth: 1, borderRadius: radius.field, minHeight: 52, paddingHorizontal: 14, paddingVertical: 12, color: colors.ink, backgroundColor: colors.paper, fontSize: 16 },
  invalidInput: { borderColor: colors.danger, borderWidth: 2 }, multiline: { minHeight: 90, textAlignVertical: 'top' },
  button: { minHeight: 48, borderRadius: radius.control, paddingHorizontal: 16, paddingVertical: 12, justifyContent: 'center', alignItems: 'center', borderWidth: 1, flexShrink: 1 },
  buttonText: { ...type.label, color: colors.primary, textAlign: 'center' }, primary: { backgroundColor: colors.primary, borderColor: colors.primary }, primaryText: { color: colors.paper },
  secondary: { backgroundColor: colors.paper, borderColor: colors.primary }, quiet: { backgroundColor: 'transparent', borderColor: colors.outline }, danger: { backgroundColor: colors.paper, borderColor: colors.danger }, dangerText: { color: colors.danger },
  disabled: { backgroundColor: colors.sunk, borderColor: colors.sunk }, disabledText: { color: colors.muted }, pressed: { backgroundColor: colors.primarySoft }, pressedPrimary: { backgroundColor: colors.primaryPressed },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' }, spread: { flexDirection: 'row', gap: 12, justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'center' }, stack: { gap: space.stack }, divider: { height: 1, backgroundColor: colors.line, marginVertical: 2 },
  tag: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.primarySoft, borderRadius: radius.tag, maxWidth: '100%' }, tagText: { ...type.caption, fontWeight: '500', color: colors.primary }, warningTag: { backgroundColor: colors.warningSoft }, warningText: { color: colors.warning },
  bannerLayer: { position: 'absolute', pointerEvents: 'box-none', left: 0, right: 0, bottom: 0, padding: 12, alignItems: 'center' },
  banner: { width: '100%', maxWidth: 656, borderColor: colors.primary, elevation: 6, shadowColor: colors.ink, shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 3 } },
  bannerError: { backgroundColor: colors.dangerSoft, borderColor: colors.danger },
  error: { backgroundColor: colors.dangerSoft, borderColor: colors.dangerSoft }, errorText: { color: colors.danger, fontSize: 16, lineHeight: 24 }, notice: { backgroundColor: colors.primarySoft },
  tabs: { flexDirection: 'row', gap: 8, padding: 8, backgroundColor: colors.paper, borderTopColor: colors.line, borderTopWidth: 1 }, tab: { flex: 1, minHeight: 56, justifyContent: 'center', alignItems: 'center', gap: 5, padding: 8, borderRadius: radius.control },
  tabSelected: { backgroundColor: colors.primarySoft }, tabText: { color: colors.muted, fontSize: 14, lineHeight: 20, fontWeight: '400', textAlign: 'center' }, tabTextSelected: { color: colors.primary, fontWeight: '600' }, counter: { color: colors.primary, fontSize: 30, fontWeight: '600' }, code: { color: colors.ink, fontSize: 17, lineHeight: 26, fontWeight: '600' },
  avatar: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary }, avatarOutlined: { backgroundColor: colors.paper, borderWidth: 1.5, borderColor: colors.primary },
  avatarInitial: { color: colors.paper, fontWeight: '700' }, avatarInitialOutlined: { color: colors.primary },
  modalBackdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'center', alignItems: 'center', padding: space.dialog }, modal: { backgroundColor: colors.paper, borderRadius: radius.modal, padding: space.dialog, width: '100%', maxWidth: 460, maxHeight: '90%' },
});
