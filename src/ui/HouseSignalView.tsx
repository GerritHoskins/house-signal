import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, BackHandler, Keyboard, KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Crypto from 'expo-crypto';
import { AuthScreen, SetupScreen } from './AccessScreens';
import { CardEditor } from './CardEditor';
import { CardHistory } from './CardHistory';
import { Dashboard } from './Dashboard';
import { Explore } from './Explore';
import { HouseholdSettings } from './HouseholdSettings';
import { Body, Button, Caption, ConfirmDialog, Heading, HouseArt, Icon, MessageBanner, MotionView, Panel, colors, ripple, styles } from './components';
import { editorDirty, makeEditorDraft, previousEditorStep, type EditorDraftState } from './editorState';
import { initialNavigation, navigationReducer, tabLayout, type MainTab } from './navigation';
import type { HouseSignalViewProps } from './types';

/** Identity/access boundaries unmount presentation drafts; session expiry does not. */
export function HouseSignalView(props: HouseSignalViewProps) {
  const scope = `${props.session?.userId ?? 'signed-out'}:${props.local.snapshot?.household.id ?? (props.local.accessRevoked ? 'revoked' : 'setup')}`;
  return <ScopedHouseSignalView key={scope} {...props} />;
}

function ScopedHouseSignalView(props: HouseSignalViewProps) {
  const [nav, dispatch] = useReducer(navigationReducer, undefined, initialNavigation);
  const [discard, setDiscard] = useState<'create' | 'edit' | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const keyboardContainer = useRef<React.ComponentRef<typeof View>>(null);
  const { width, fontScale } = useWindowDimensions();
  const tabs = tabLayout(width, fontScale);
  const expanded = tabs.kind === 'rail', stackedNavigation = tabs.kind === 'stacked';
  const homeScroll = useRef<React.ComponentRef<typeof ScrollView>>(null), exploreScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollToCard = useCallback((heading: React.ComponentRef<typeof Text>) => {
    const content = homeScroll.current?.getInnerViewRef();
    if (content) heading.measureLayout(content,
      (_x, y) => homeScroll.current?.scrollTo({ y: Math.max(0, y - 24), animated: false }),
      () => homeScroll.current?.scrollToEnd({ animated: false }));
  }, []);
  const resumeEdit = useCallback(() => dispatch({ type: 'resume-edit' }), []);
  const openExplore = useCallback(() => dispatch({ type: 'tab', tab: 'explore' }), []);
  const openHistory = useCallback((card: { id: string }) => dispatch({ type: 'history', cardId: card.id }), []);
  const shared = !!props.session && !!props.local.snapshot && !props.local.accessRevoked;
  const recovering = !!props.sessionExpired || !!props.credentialFailure;
  const selectedCard = props.local.snapshot?.cards.find(card => card.id === nav.selectedCardId) ?? null;
  const editingCard = props.local.snapshot?.cards.find(card => card.id === nav.edit?.id) ?? null;
  const homeStep = nav.home === 'editor' ? nav.edit?.step ?? 'configure' : nav.home;
  const exploreStep = nav.create?.step ?? 'explore';
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!recovering) setRecoveryOpen(false); }, [recovering]);
  // The pull spinner tracks only this gesture, so background sync never drives the
  // scroll view's refresh state. iOS ignores RefreshControl.enabled, and a second
  // gesture can arrive before React renders the busy state, so both are guarded here.
  const refreshEnabled = !props.busy && props.online && !recovering;
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const pullRequest = useRef<{ mounted: boolean; request: object | null }>({ mounted: true, request: null });
  useEffect(() => {
    pullRequest.current.mounted = true;
    return () => { pullRequest.current.mounted = false; pullRequest.current.request = null; };
  }, []);
  const pullToRefresh = () => {
    if (!pullRequest.current.mounted || !refreshEnabled || pullRequest.current.request) return;
    const request = {};
    pullRequest.current.request = request;
    setPullRefreshing(true);
    void (async () => {
      try { await props.onSync(); }
      catch { /* The controller already exposes the failure to the user. */ }
      finally {
        if (pullRequest.current.request === request) { pullRequest.current.request = null; setPullRefreshing(false); }
      }
    })();
  };
  useEffect(() => { homeScroll.current?.scrollTo({ y: 0, animated: false }); }, [homeStep, nav.selectedCardId]);
  useEffect(() => { exploreScroll.current?.scrollTo({ y: 0, animated: false }); }, [exploreStep]);
  const statusMessage = props.error || props.notice;
  useEffect(() => {
    if (statusMessage) AccessibilityInfo.announceForAccessibilityWithOptions(statusMessage, { queue: !props.error });
  }, [statusMessage, props.error]);
  const routeLabel = nav.tab === 'household' ? 'Household' : nav.tab === 'explore'
    ? nav.create ? nav.create.step === 'review' ? 'Review your new card' : nav.create.step === 'configure' ? 'Set up your card' : nav.create.name : 'Choose a card'
    : nav.home === 'board' ? props.local.snapshot?.household.name ?? 'Home' : nav.home === 'history' ? selectedCard?.name ?? 'Home' : nav.edit?.step === 'review' ? 'Review card changes' : 'Edit card';
  useEffect(() => { if (shared) AccessibilityInfo.announceForAccessibility(routeLabel); }, [shared, routeLabel, nav.tab]);
  // Each screen change gets a new key, which moves screen-reader focus to that screen's title.
  // The first screen keeps no key, so launch leaves focus to the system.
  const route = nav.tab === 'home' ? `home:${homeStep}:${nav.selectedCardId ?? ''}` : nav.tab === 'explore' ? `explore:${exploreStep}` : 'household';
  const visit = useRef({ route, count: 0 });
  if (visit.current.route !== route) visit.current = { route, count: visit.current.count + 1 };
  const focusKey = (tab: MainTab) => visit.current.count > 0 && nav.tab === tab && !recoveryOpen ? `${route}#${visit.current.count}` : null;
  const cancelEditor = useCallback((kind: 'create' | 'edit') => {
    if (props.busy) return;
    const draft = kind === 'create' ? nav.create : nav.edit;
    if (draft && editorDirty(draft)) setDiscard(kind);
    else dispatch({ type: kind === 'create' ? 'discard-create' : 'discard-edit' });
  }, [nav.create, nav.edit, props.busy]);
  const backEditor = useCallback((kind: 'create' | 'edit') => {
    if (props.busy) return;
    const draft = kind === 'create' ? nav.create : nav.edit;
    const previous = draft && previousEditorStep(draft);
    if (previous) dispatch({ type: kind === 'create' ? 'update-create' : 'update-edit', draft: previous }); else cancelEditor(kind);
  }, [nav.create, nav.edit, props.busy, cancelEditor]);
  /** One step back, for Android back and the VoiceOver escape gesture. False on the first screen. */
  const goBack = useCallback((): boolean => {
    if (recoveryOpen) { if (!props.busy) { Keyboard.dismiss(); setRecoveryOpen(false); } return true; }
    if (nav.tab === 'explore' && nav.create) { backEditor('create'); return true; }
    if (nav.tab === 'home' && nav.home === 'editor') { backEditor('edit'); return true; }
    if (nav.tab === 'home' && nav.home === 'history') { dispatch({ type: 'board' }); return true; }
    if (nav.tab !== 'home') { dispatch({ type: 'tab', tab: 'home' }); return true; }
    return false;
  }, [nav.tab, nav.home, nav.create, backEditor, recoveryOpen, props.busy]);
  useEffect(() => {
    if (!shared) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => listener.remove();
  }, [shared, goBack]);

  // A queued report is confirmed on its own card, so that notice gets no banner.
  const banner = <MessageBanner error={props.error} notice={props.notice?.startsWith('Saved on this phone.') ? null : props.notice} onDismiss={props.onClearMessage} />;
  const notices = <>
    {recovering && shared ? <View style={[styles.panel, { backgroundColor: colors.warningSoft }]}>
      <Heading>{props.credentialFailure ? 'Reconnect your account' : 'Sign in to share'}</Heading>
      <Body>Your saved copy and phone-only changes remain here. You can keep recording while you reconnect.</Body>
      <Button title="Reconnect your account" tone="secondary" disabled={props.busy} onPress={() => { Keyboard.dismiss(); setRecoveryOpen(true); }} />
    </View> : null}
  </>;
  const tabItems: { id: MainTab; label: string }[] = [{ id: 'home', label: 'Home' }, { id: 'explore', label: 'Explore' }, { id: 'household', label: 'Household' }];
  const navigation = <View style={[styles.tabs, expanded && shell.rail, expanded && { width: tabs.railWidth }, stackedNavigation && shell.stackedTabs]} accessibilityRole="tablist">
    {tabItems.map(tab => <Pressable key={tab.id} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: nav.tab === tab.id }}
      onPress={() => { Keyboard.dismiss(); dispatch({ type: 'tab', tab: tab.id }); }} android_ripple={ripple} style={({ pressed }) => [styles.tab, tabs.kind === 'row' && shell.rowTab, expanded && shell.railTab, stackedNavigation && shell.stackedTab, nav.tab === tab.id && styles.tabSelected, pressed && styles.pressed]}>
      <Icon name={tab.id} color={nav.tab === tab.id ? colors.primary : colors.muted} /><Text style={[styles.tabText, nav.tab === tab.id && styles.tabTextSelected]}>{tab.label}</Text>
    </Pressable>)}
  </View>;
  const editProps = (kind: 'create' | 'edit', draft: EditorDraftState) => ({
    card: kind === 'edit' ? editingCard : null, draft, busy: props.busy, focusKey: focusKey(kind === 'edit' ? 'home' : 'explore'),
    onChange: (next: EditorDraftState) => dispatch({ type: kind === 'create' ? 'update-create' : 'update-edit', draft: next }),
    onSave: props.onSaveCard,
    onSaved: () => dispatch({ type: kind === 'create' ? 'saved-create' : 'saved-edit', cardId: draft.id! }),
    onBack: () => backEditor(kind), onCancel: () => cancelEditor(kind),
  });
  const refresh = <RefreshControl refreshing={pullRefreshing} tintColor={colors.primary} colors={[colors.primary]} progressBackgroundColor={colors.paper} enabled={refreshEnabled} onRefresh={pullToRefresh} />;

  return <SafeAreaView style={styles.page} edges={['top', 'bottom', 'left', 'right']}>
    <View ref={keyboardContainer} style={shell.fill} onAccessibilityEscape={shared ? () => { goBack(); } : undefined} onLayout={() => {
      keyboardContainer.current?.measureInWindow((_x, y) => setKeyboardOffset(y));
    }}>
    <KeyboardAvoidingView style={shell.fill} behavior="padding" keyboardVerticalOffset={keyboardOffset}>
      {!shared || props.loading || !props.configured ? <View style={shell.fill}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {props.loading ? <Panel><ActivityIndicator size="large" color={colors.primary} accessibilityLabel="Loading household" /><Heading>Opening your household…</Heading><Caption>Checking the saved copy and your sign-in session.</Caption></Panel>
          : !props.configured ? <><HouseArt /><Text accessibilityRole="header" style={styles.title}>A home, a few shared moments.</Text><Panel><Heading>This build is not connected yet</Heading><Body>Your household service must be configured before you can sign in or share reports.</Body><Caption>Ask the person setting up HouseSignal for the configured private installation. No activity has been recorded.</Caption></Panel></>
            : !props.session ? <AuthScreen {...props} /> : <>{recovering ? <AuthScreen {...props} /> : null}<SetupScreen {...props} /></>}
      </ScrollView>{banner}</View> : <><View style={[shell.fill, expanded && shell.horizontal, recoveryOpen && shell.hidden]} accessibilityElementsHidden={recoveryOpen} importantForAccessibility={recoveryOpen ? 'no-hide-descendants' : 'auto'}>
        {expanded ? navigation : null}
        <View style={shell.fill}>
          <ScrollView ref={homeScroll} style={nav.tab !== 'home' && shell.hidden} accessibilityElementsHidden={nav.tab !== 'home'} importantForAccessibility={nav.tab === 'home' ? 'auto' : 'no-hide-descendants'} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" refreshControl={nav.home === 'board' ? refresh : undefined}>
            {nav.tab === 'home' ? notices : null}
            <MotionView transitionKey={`${nav.tab}:${homeStep}:${nav.selectedCardId ?? ''}`} nested={nav.home !== 'board'}>
              {nav.home === 'editor' && nav.edit && editingCard ? <CardEditor {...editProps('edit', nav.edit)} />
                : nav.home === 'history' && selectedCard ? <CardHistory {...props} card={selectedCard} now={now} focusKey={focusKey('home')} onClose={() => dispatch({ type: 'board' })}
                  editBlockedReason={nav.edit && nav.edit.id !== selectedCard.id ? `Finish editing ${nav.edit.name} first. Your draft is available from Home.` : undefined}
                  onEdit={() => dispatch({ type: 'edit', draft: nav.edit ?? makeEditorDraft(selectedCard, 'edit') })} />
                  : <Dashboard {...props} now={now} active={nav.tab === 'home'} focusKey={nav.focusCardId ? null : focusKey('home')} focusCardId={nav.focusCardId ?? undefined} onFocusCard={scrollToCard} retainedEditName={nav.edit?.name}
                    onResumeEdit={resumeEdit} onCreateCard={openExplore} onOpenCard={openHistory} />}
            </MotionView>
          </ScrollView>
          <ScrollView ref={exploreScroll} style={nav.tab !== 'explore' && shell.hidden} accessibilityElementsHidden={nav.tab !== 'explore'} importantForAccessibility={nav.tab === 'explore' ? 'auto' : 'no-hide-descendants'} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {nav.tab === 'explore' ? notices : null}
            <MotionView transitionKey={`${nav.tab}:${exploreStep}`} nested={!!nav.create}>
              <View style={nav.create ? shell.hidden : undefined} accessibilityElementsHidden={!!nav.create} importantForAccessibility={nav.create ? 'no-hide-descendants' : 'auto'}>
                <Explore busy={props.busy} focusKey={nav.create ? null : focusKey('explore')} onChoose={template => dispatch({ type: 'create', draft: makeEditorDraft({ ...template.config, id: Crypto.randomUUID() }) })} />
              </View>
              {nav.create ? <CardEditor {...editProps('create', nav.create)} /> : null}
            </MotionView>
          </ScrollView>
          <ScrollView style={nav.tab !== 'household' && shell.hidden} accessibilityElementsHidden={nav.tab !== 'household'} importantForAccessibility={nav.tab === 'household' ? 'auto' : 'no-hide-descendants'} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={refresh}>
            {nav.tab === 'household' ? notices : null}<MotionView transitionKey={nav.tab}><HouseholdSettings {...props} focusKey={focusKey('household')} /></MotionView>
          </ScrollView>
          {banner}
        </View>
        {!expanded ? navigation : null}
      </View>
      {recovering ? <ScrollView style={[shell.fill, !recoveryOpen && shell.hidden]} accessibilityElementsHidden={!recoveryOpen} importantForAccessibility={recoveryOpen ? 'auto' : 'no-hide-descendants'} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Button title="Keep recording" tone="quiet" disabled={props.busy} onPress={() => { Keyboard.dismiss(); setRecoveryOpen(false); }} />
        {props.error ? <Text accessibilityRole="alert" style={styles.errorText}>{props.error}</Text> : null}
        <AuthScreen {...props} active={recoveryOpen} />
      </ScrollView> : null}</>}
      <ConfirmDialog visible={!!discard} title="Discard this draft?" message="Your unconfirmed changes will be lost. Nothing has been recorded or shared."
        confirmLabel="Discard draft" cancelLabel="Keep editing" danger onCancel={() => setDiscard(null)}
        onConfirm={async () => { if (discard) dispatch({ type: discard === 'create' ? 'discard-create' : 'discard-edit' }); }} />
    </KeyboardAvoidingView>
    </View>
  </SafeAreaView>;
}
const shell = StyleSheet.create({
  fill: { flex: 1 }, horizontal: { flexDirection: 'row' }, hidden: { display: 'none' },
  rail: { width: 124, flexDirection: 'column', borderTopWidth: 0, borderRightWidth: 1, borderRightColor: colors.line, paddingTop: 20, gap: 12 },
  railTab: { flex: 0, minHeight: 80 }, rowTab: { paddingHorizontal: 4 },
  stackedTabs: { flexDirection: 'column', gap: 4, padding: 4 },
  stackedTab: { flex: 0, minHeight: 48, flexDirection: 'row', justifyContent: 'flex-start', paddingHorizontal: 16, gap: 12 },
});
