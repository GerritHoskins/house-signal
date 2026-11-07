import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AuthScreen, SetupScreen } from './AccessScreens';
import { CardEditor } from './CardEditor';
import { CardHistory } from './CardHistory';
import { Dashboard } from './Dashboard';
import { HouseholdSettings } from './HouseholdSettings';
import { Body, Button, Caption, Heading, Panel, colors, styles } from './components';
import type { HouseSignalViewProps } from './types';

function HouseholdScrollView({ onRefresh, refreshEnabled, ...scrollProps }: Omit<React.ComponentProps<typeof ScrollView>, 'refreshControl'> & {
  onRefresh?: () => Promise<void>; refreshEnabled: boolean;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const lifecycle = useRef<{ mounted: boolean; request: object | null }>({ mounted: true, request: null });
  useEffect(() => {
    lifecycle.current.mounted = true;
    return () => { lifecycle.current.mounted = false; lifecycle.current.request = null; };
  }, []);
  const refresh = () => {
    // iOS ignores RefreshControl.enabled. Also reject a second gesture before
    // React has rendered the controller's busy state.
    if (!lifecycle.current.mounted || !refreshEnabled || !onRefresh || lifecycle.current.request) return;
    const request = {};
    lifecycle.current.request = request;
    setRefreshing(true);
    void (async () => {
      try { await onRefresh(); }
      catch { /* The controller already exposes the failure to the user. */ }
      finally {
        if (lifecycle.current.request === request) {
          lifecycle.current.request = null;
          setRefreshing(false);
        }
      }
    })();
  };
  return <ScrollView {...scrollProps} refreshControl={onRefresh ?
    <RefreshControl refreshing={refreshing} tintColor={colors.primary} enabled={refreshEnabled} onRefresh={refresh} /> : undefined} />;
}

export function HouseSignalView(props: HouseSignalViewProps) {
  const [screen, setScreen] = useState<'dashboard' | 'settings' | 'history' | 'editor'>('dashboard');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const householdId = props.local.snapshot?.household.id;
  useEffect(() => { setScreen('dashboard'); setSelectedCardId(null); }, [props.session?.userId, householdId]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const selectedCard = props.local.snapshot?.cards.find(card => card.id === selectedCardId) ?? null;
  const shared = !!props.session && !!props.local.snapshot && !props.local.accessRevoked;
  const tabScreen = screen === 'dashboard' || screen === 'settings';
  useEffect(() => {
    if (!shared) return;
    const label = screen === 'dashboard' ? 'Household dashboard' : screen === 'settings' ? 'Household settings'
      : screen === 'editor' ? selectedCardId ? 'Edit activity card' : 'Create activity card' : 'Activity history';
    AccessibilityInfo.announceForAccessibility(label);
  }, [screen, selectedCardId, shared]);
  const statusMessage = props.error || props.notice;
  const statusIsError = !!props.error;
  useEffect(() => {
    // Live regions cover TalkBack; iOS needs an explicit status announcement.
    if (Platform.OS === 'ios' && statusMessage) {
      AccessibilityInfo.announceForAccessibilityWithOptions(statusMessage, { queue: !statusIsError });
    }
  }, [statusMessage, statusIsError]);
  return <SafeAreaView style={styles.page} edges={['top', 'bottom']}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <HouseholdScrollView key={JSON.stringify([screen, selectedCardId, props.session?.userId ?? null, householdId ?? null])}
        contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
        refreshEnabled={!props.busy && props.online && !props.sessionExpired && !props.credentialFailure}
        onRefresh={shared && tabScreen ? props.onSync : undefined}>
        <View style={styles.header}><Text style={styles.brand}>HOUSE SIGNAL</Text><Caption>A shared memory for home</Caption></View>
        {props.error ? <View style={[styles.panel, styles.error]} accessibilityLiveRegion="assertive">
          <Text accessibilityRole="alert" style={styles.errorText}>{props.error}</Text>
          <Button title="Dismiss message" tone="quiet" onPress={props.onClearMessage} />
        </View> : props.notice ? <View style={[styles.panel, styles.notice]} accessibilityLiveRegion="polite"><Body>{props.notice}</Body><Button title="Dismiss message" tone="quiet" onPress={props.onClearMessage} /></View> : null}
        {props.loading ? <Panel><ActivityIndicator size="large" color={colors.primary} accessibilityLabel="Loading household" /><Heading>Opening your household…</Heading><Caption>Checking the saved copy and your sign-in session.</Caption></Panel>
          : !props.configured ? <>
            <Text accessibilityRole="header" style={styles.title}>Your home, remembered.</Text>
            <Panel><Heading>This build is not connected yet</Heading><Body>Your household service must be configured before you can sign in or share reports.</Body><Caption>Ask the person setting up HouseSignal for the configured private installation. No activity has been recorded.</Caption></Panel>
            <Panel><Heading>Small reports. A clearer picture.</Heading><Body>Remember the last laundry cycle, when plants were watered, or whether recycling was taken out — with each person’s reports and corrections kept visible.</Body></Panel>
          </> : !props.session ? <AuthScreen {...props} /> : !shared ? <>{props.sessionExpired || props.credentialFailure ? <AuthScreen {...props} /> : null}<SetupScreen {...props} /></> : <>
            {props.sessionExpired || props.credentialFailure ? <AuthScreen {...props} /> : null}
            {tabScreen ? <View style={styles.tabs} accessibilityRole="tablist">
              {([{ id: 'dashboard', label: 'Dashboard' }, { id: 'settings', label: 'Household' }] as const).map(tab => <Pressable key={tab.id}
                accessibilityRole="tab" accessibilityState={{ selected: screen === tab.id }} onPress={() => setScreen(tab.id)} style={[styles.tab, screen === tab.id && styles.tabSelected]}>
                <Text style={[styles.tabText, screen === tab.id && styles.tabTextSelected]}>{tab.label}</Text>
              </Pressable>)}
            </View> : null}
            {screen === 'editor' ? <CardEditor card={selectedCard} busy={props.busy} onSave={props.onSaveCard}
              onClose={() => setScreen(selectedCard ? 'history' : 'dashboard')} />
              : screen === 'history' && selectedCard ? <CardHistory key={selectedCard.id} {...props} card={selectedCard} onClose={() => setScreen('dashboard')} onEdit={() => setScreen('editor')} />
                : screen === 'settings' ? <HouseholdSettings {...props} />
                  : <Dashboard {...props} now={now} onCreateCard={() => { setSelectedCardId(null); setScreen('editor'); }} onOpenCard={card => { setSelectedCardId(card.id); setScreen('history'); }} />}
          </>}
      </HouseholdScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
