import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Button, Caption, ConfirmDialog, Disclosure, Field, Heading, HouseArt, colors, radius, styles } from './components';
import { QueueEntry } from './Dashboard';
import { householdSwitchMessage, localLossMessage, prepareSetup, remoteActionReason, signInCode, type SetupField, type SetupMode, type SetupRequest } from './accessState';
import type { HouseSignalViewProps } from './types';

interface Confirmation { title: string; message: string; confirmLabel: string; action(): Promise<void>; danger?: boolean }

/** `active` is false while the form is kept mounted behind another screen. */
export function AuthScreen(props: HouseSignalViewProps & { active?: boolean }) {
  const [email, setEmail] = useState(props.session?.email ?? '');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [fieldError, setFieldError] = useState<{ field: 'email' | 'code'; message: string } | null>(null);
  const [resetConfirmation, setResetConfirmation] = useState(false);
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const codeRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const recovering = (!!props.sessionExpired || !!props.credentialFailure) && !!props.session;
  const sending = useRef(false);
  const send = async () => {
    if (props.busy || sending.current || !props.online) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFieldError({ field: 'email', message: 'Enter a complete email address.' }); emailRef.current?.focus(); return;
    }
    sending.current = true;
    setFieldError(null);
    try { await props.onSendCode(email.trim().toLowerCase()); setSent(true); }
    catch { /* The controller distinguishes network and service errors. Keep the entered email. */ }
    finally { sending.current = false; }
  };
  const verify = async () => {
    if (props.busy || sending.current || !props.online) return;
    const entered = signInCode(code);
    if (!entered) {
      setFieldError({ field: 'code', message: 'Enter the complete sign-in code from your email.' }); codeRef.current?.focus(); return;
    }
    sending.current = true;
    setFieldError(null);
    try { await props.onVerifyCode(email.trim().toLowerCase(), entered); }
    catch (failure) {
      if (failure instanceof Error && /(?:code|token|otp|expired|invalid)/i.test(failure.message)) setFieldError({ field: 'code', message: failure.message });
      codeRef.current?.focus(); // Keep the code; transport failures remain a controller message.
    }
    finally { sending.current = false; }
  };
  const backToEmail = () => { if (props.busy) return; setSent(false); setCode(''); setFieldError(null); props.onClearMessage(); };
  const onCodeStep = sent && props.active !== false;
  useEffect(() => {
    // Without this, Android back on the code step closes the app.
    if (!onCodeStep) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { backToEmail(); return true; });
    return () => back.remove();
  }, [onCodeStep, props.busy]);
  return <>
    {!recovering ? <View style={styles.header}>
      <HouseArt />
      <Text accessibilityRole="header" style={styles.title}>A home, a few{ '\n' }shared moments.</Text>
      <Body>Know what was last reported, who reported it, and when. A private space for two adults sharing one home.</Body>
    </View> : <View style={accessStyles.recovery}>
      <Heading>Reconnect your account</Heading>
      <Body>{props.credentialFailure ? 'Saved sign-in data could not be read.' : 'Your session has expired.'} Your saved work stays on this phone while you reconnect to the same account.</Body>
      {props.local.snapshot && !props.local.accessRevoked ? <Caption>You can still record reports in your saved household. Sharing waits until sign-in succeeds.</Caption> : null}
    </View>}
    <View style={styles.stack} onAccessibilityEscape={onCodeStep ? backToEmail : undefined}>
      {sent ? <><Heading>Check your email</Heading><Body>Enter the sign-in code sent to {email.trim()}.</Body></> : null}
      {!sent ? <Field key="email" label="Your email" initialValue={email} onChangeText={value => { setEmail(value); setFieldError(null); }} inputRef={emailRef}
        error={fieldError?.field === 'email' ? fieldError.message : undefined}
        autoCapitalize="none" autoCorrect={false} spellCheck={false} smartInsertDelete={false}
        autoComplete="email" keyboardType="email-address" textContentType="emailAddress" editable={!props.busy && !recovering}
        placeholder="you@example.com" hint="We use a one-time code. No password to remember." onSubmitEditing={() => { void send(); }} returnKeyType="send" />
        : <Field key="code" label="Sign-in code" initialValue={code} onChangeText={value => { setCode(value); setFieldError(null); }} inputRef={codeRef}
          error={fieldError?.field === 'code' ? fieldError.message : undefined}
          autoCapitalize="none" autoCorrect={false} spellCheck={false} smartInsertDelete={false}
          keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" maxLength={8}
          editable={!props.busy} placeholder="Your sign-in code" hint="Use the most recent code from your email." onSubmitEditing={() => { void verify(); }} />}
      {sent ? <>
        <Button title={props.busy ? 'Signing in…' : 'Continue'} disabled={props.busy || !props.online} onPress={() => { void verify(); }} />
        <Button title="Resend code" tone="quiet" disabled={props.busy || !props.online} onPress={() => { void send(); }} />
        {!recovering ? <Button title="Use a different email" tone="quiet" disabled={props.busy} onPress={backToEmail} /> : null}
      </> : <Button title={props.busy ? 'Sending code…' : 'Send sign-in code'} disabled={props.busy || !props.online} onPress={() => { void send(); }} />}
      {!props.online ? <Caption>Connect to the internet to receive and verify a sign-in code.</Caption> : null}
      {recovering ? <Caption>This email is fixed to the account that owns this phone’s saved work.</Caption> : null}
    </View>
    {props.credentialFailure ? <Disclosure title="Damaged sign-in data">
      <Body>If reconnecting cannot restore access, you can clear this phone’s local data and sign in again.</Body>
      <Button title="Clear damaged sign-in data" tone="danger" disabled={props.busy} onPress={() => setResetConfirmation(true)} />
    </Disclosure> : null}
    {!recovering ? <Caption>Your household reports belong to the two of you. Nothing is automatically tracked.</Caption> : null}
    <ConfirmDialog visible={resetConfirmation} title="Clear this phone’s sign-in data?"
      message="This erases saved sign-in credentials, the downloaded household copy, and all pending or rejected changes on this phone. Accepted shared household history stays unchanged. You will need to sign in again."
      confirmLabel="Clear local data" danger busy={props.busy} onConfirm={props.onResetLocalSession} onCancel={() => setResetConfirmation(false)} />
  </>;
}

export function SetupScreen(props: HouseSignalViewProps) {
  const [mode, setMode] = useState<SetupMode>('create');
  const [name, setName] = useState('');
  const [householdName, setHouseholdName] = useState('Our home');
  const [token, setToken] = useState('');
  const [showSetup, setShowSetup] = useState(false);
  const [validation, setValidation] = useState<{ field: SetupField; message: string } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const nameRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const householdRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const tokenRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const submitting = useRef(false);
  const remoteReason = remoteActionReason(props);
  const revoked = props.local.accessRevoked;
  const retained = props.local.outbox;
  const displayingForm = !revoked || showSetup;
  useEffect(() => {
    if (!revoked || !showSetup) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (confirmation) { if (!props.busy) setConfirmation(null); return true; }
      setShowSetup(false); return true;
    });
    return () => back.remove();
  }, [revoked, showSetup, confirmation, props.busy]);
  const perform = async (request: SetupRequest) => {
    if (submitting.current || props.busy) throw new Error('Wait for the current action to finish. Your entered details are kept.');
    if (remoteReason) throw new Error(remoteReason);
    submitting.current = true;
    try {
      if (request.mode === 'create') await props.onCreateHousehold(request.householdName, request.name);
      else await props.onJoinHousehold(request.token, request.name);
    } catch (error) {
      // An unavailable invitation retains all form values; the real service reason remains visible.
      if (request.mode === 'join') {
        if (error instanceof Error && /(?:invitation|invite|code|token)/i.test(error.message)) setValidation({ field: 'token', message: error.message });
        tokenRef.current?.focus();
      }
      throw error;
    } finally { submitting.current = false; }
  };
  const submit = () => {
    if (props.busy || remoteReason || submitting.current) return;
    const result = prepareSetup({ mode, name, householdName, token }, retained);
    if (result.error) {
      setValidation(result.error);
      ({ name: nameRef, householdName: householdRef, token: tokenRef })[result.error.field].current?.focus();
      return;
    }
    setValidation(null);
    const request = result.request;
    if (request.retainedCount) {
      setConfirmation({ title: 'Switch households?', message: householdSwitchMessage(request.retainedCount), confirmLabel: 'Clear retained changes & continue', danger: true, action: () => perform(request) });
    } else void perform(request).catch(() => undefined);
  };
  const accountControls = <View style={accessStyles.section}>
    <Heading>Account & access</Heading>
    <Caption>Signed in as {props.session?.email}.</Caption>
    <Button title="Sign out of this phone" tone="quiet" disabled={props.busy} onPress={() => setConfirmation({ title: 'Sign out of this phone?', message: localLossMessage(retained.length), confirmLabel: 'Sign out', danger: true, action: props.onSignOut })} />
    <Button title="Delete account" tone="danger" disabled={props.busy || !!remoteReason} onPress={() => setConfirmation({ title: 'Delete your account?', message: 'This permanently removes your sign-in account. Earlier shared reports and correction links keep their facts with anonymous attribution. The local household copy and all phone-only changes will be removed. This cannot be undone.', confirmLabel: 'Delete account', danger: true, action: props.onDeleteAccount })} />
    {remoteReason ? <Caption>{remoteReason} Account deletion needs an active connection and sign-in.</Caption> : null}
  </View>;
  return <>
    {revoked && showSetup ? <Button title="Back to access details" tone="quiet" onPress={() => setShowSetup(false)} /> : null}
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{revoked && !showSetup ? 'Household access ended' : 'Create or join a household'}</Text>
      <Body>{revoked && !showSetup ? 'The shared copy was cleared from this phone. Changes waiting to be shared were rejected.' : 'Start a household or join with an invitation.'}</Body>
    </View>
    {!showSetup ? <View style={styles.stack}>
      <Button title={props.syncing ? 'Checking access…' : revoked ? 'Check access again' : 'Reconnect to an existing household'} tone="secondary"
        disabled={props.busy || props.syncing || !!remoteReason} onPress={() => { void props.onSync().catch(() => undefined); }} />
      <Caption>{remoteReason ?? (revoked ? 'Checks whether your membership has been restored. Rejected changes stay rejected.' : 'Already have a household? Check your membership with the same account.')}</Caption>
    </View> : null}
    {revoked && retained.length ? <View style={accessStyles.section}>
      <Heading>Changes kept on this phone</Heading>
      <Body>These were not shared. Rejected changes will not retry automatically.</Body>
      {retained.map(entry => <View key={entry.operation.id} style={accessStyles.retainedEntry}><QueueEntry entry={entry} /></View>)}
      <Caption>Creating or joining a household clears these changes. They are never uploaded to another household.</Caption>
    </View> : null}
    {revoked && !showSetup ? <Button title="Join or create a household" tone="secondary" disabled={props.busy} onPress={() => setShowSetup(true)} /> : null}
    {displayingForm ? <View style={styles.stack}>
      <View style={accessStyles.choices}>
        <View style={accessStyles.choice}><Button title="Create household" tone={mode === 'create' ? 'secondary' : 'quiet'} selected={mode === 'create'} disabled={props.busy} onPress={() => { setMode('create'); setValidation(null); }} /></View>
        <View style={accessStyles.choice}><Button title="Join household" tone={mode === 'join' ? 'secondary' : 'quiet'} selected={mode === 'join'} disabled={props.busy} onPress={() => { setMode('join'); setValidation(null); }} /></View>
      </View>
      <Field key="name" label="Your name in reports" initialValue={name} onChangeText={value => { setName(value); setValidation(null); }} inputRef={nameRef}
        error={validation?.field === 'name' ? validation.message : undefined} maxLength={60} autoComplete="given-name" textContentType="givenName" autoCapitalize="words" editable={!props.busy} hint="The name shown with your reports."
        returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => (mode === 'create' ? householdRef : tokenRef).current?.focus()} />
      {mode === 'create' ? <Field key="household" label="Household name" initialValue={householdName} onChangeText={value => { setHouseholdName(value); setValidation(null); }} inputRef={householdRef}
        error={validation?.field === 'householdName' ? validation.message : undefined} maxLength={80} editable={!props.busy} hint="Up to 80 characters." returnKeyType="done" onSubmitEditing={submit} />
        : <Field key="invitation" label="Invitation code" initialValue={token} onChangeText={value => { setToken(value); setValidation(null); }} inputRef={tokenRef}
          error={validation?.field === 'token' ? validation.message : undefined} autoCapitalize="none" autoCorrect={false} editable={!props.busy}
          placeholder="Paste the code you received" hint="Single use, valid for 24 hours. A household has room for two adults." returnKeyType="done" onSubmitEditing={submit} />}
      <Button title={props.busy ? 'Connecting…' : mode === 'create' ? 'Create our household' : 'Accept invitation'} disabled={props.busy || !!remoteReason} onPress={submit} />
      {remoteReason ? <Caption>{remoteReason} Setting up shared access requires an active connection and sign-in.</Caption> : null}
    </View> : null}
    {accountControls}
    <ConfirmDialog visible={confirmation !== null} title={confirmation?.title ?? ''} message={confirmation?.message ?? ''}
      confirmLabel={confirmation?.confirmLabel ?? 'Confirm'} cancelLabel={confirmation?.title === 'Switch households?' ? 'Keep retained changes' : 'Cancel'} danger={confirmation?.danger} busy={props.busy}
      onConfirm={confirmation?.action ?? (() => Promise.resolve())} onCancel={() => setConfirmation(null)} />
  </>;
}

const accessStyles = StyleSheet.create({
  recovery: { gap: 10, padding: 18, borderRadius: radius.panel, backgroundColor: colors.warningSoft },
  section: { gap: 12, paddingTop: 24, borderTopColor: colors.line, borderTopWidth: 1 },
  retainedEntry: { gap: 8, paddingVertical: 12, borderBottomColor: colors.line, borderBottomWidth: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choice: { flexBasis: 145, flexGrow: 1 },
});
