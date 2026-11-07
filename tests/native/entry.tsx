import React, { useEffect, useRef, useState } from 'react';
import { registerRootComponent } from 'expo';
import * as Crypto from 'expo-crypto';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { cleanInterruptedRun, inspectRun, runNativeTests, type Report } from './suite';
import { cleanupFailureLabel } from './storage';

// This only proves a new JS runtime. The operator separately verifies an OS process restart.
const RUNTIME = Crypto.randomUUID();
const INITIAL: Report = { phase: 'ready', results: [], message: 'Checking the test-only registry.' };

function NativeIntegrationHarness() {
  const [report, setReport] = useState<Report>(INITIAL);
  const [busy, setBusy] = useState(true);
  const running = useRef(false);
  useEffect(() => {
    let current = true;
    inspectRun().then(value => { if (current) setReport(value); }).catch(() => {
      if (current) setReport({ phase: 'cleanup-required', results: [], message: 'FAIL: The test-only registry could not be read. No app session was accessed.' });
    }).finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, []);
  const act = async (cleanup: boolean) => {
    if (running.current || busy) return;
    running.current = true; setBusy(true);
    setReport(previous => ({ ...previous, phase: 'running', message: cleanup ? 'Cleaning only test data.' : 'Running synthetic native integration checks.' }));
    try {
      setReport(cleanup ? await cleanInterruptedRun() : await runNativeTests(RUNTIME, setReport));
    } catch (error) {
      setReport(previous => ({ ...previous, phase: 'cleanup-required', message: `FAIL: ${cleanupFailureLabel(error)} could not finish. Only the test namespace was accessed.` }));
    } finally { running.current = false; setBusy(false); }
  };
  return <SafeAreaProvider><SafeAreaView style={styles.safe}>
    <ScrollView contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.heading}>Native integration tests</Text>
      <Text style={styles.body}>Test build only. Synthetic data, real SecureStore and SQLite. No sign-in or network calls.</Text>
      <Text style={styles.body}>Injected failures test recovery around native operations. They do not establish a physical Keychain or Keystore failure.</Text>
      <Text accessibilityLiveRegion="polite" style={styles.status}>{report.message}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Run tests" accessibilityState={{ disabled: busy || report.phase === 'cleanup-required' }}
        disabled={busy || report.phase === 'cleanup-required'} onPress={() => { void act(false); }} style={[styles.button, (busy || report.phase === 'cleanup-required') && styles.disabled]}>
        <Text style={styles.buttonText}>Run tests</Text>
      </Pressable>
      {(report.phase === 'cleanup-required' || report.phase === 'restart-required') && <Pressable accessibilityRole="button"
        accessibilityLabel="Clean up test data" accessibilityState={{ disabled: busy }} disabled={busy}
        onPress={() => { void act(true); }} style={[styles.button, busy && styles.disabled]}>
        <Text style={styles.buttonText}>Clean up test data</Text>
      </Pressable>}
      <View>{report.results.map((result, index) => <Text key={index} style={styles.body}>{result.status}: {result.name}</Text>)}</View>
      <Text style={styles.caption}>Do not use this temporary build for household work. Restore the normal entry and build after verification.</Text>
    </ScrollView>
  </SafeAreaView></SafeAreaProvider>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 24, gap: 16 },
  heading: { fontSize: 26, fontWeight: '700', color: '#111' },
  body: { fontSize: 18, lineHeight: 26, color: '#111' },
  status: { fontSize: 18, lineHeight: 26, fontWeight: '600', color: '#111' },
  caption: { fontSize: 16, lineHeight: 24, color: '#333' },
  button: { minHeight: 52, padding: 16, borderRadius: 8, backgroundColor: '#174d77' },
  buttonText: { fontSize: 18, fontWeight: '600', color: '#fff', textAlign: 'center' },
  disabled: { opacity: 0.45 },
});
registerRootComponent(NativeIntegrationHarness);
