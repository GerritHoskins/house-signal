import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Body, Button, Caption, Field, Heading, Panel, styles } from './components';
import type { HouseSignalViewProps } from './types';

function AuthField({ initialValue, ...props }: Omit<React.ComponentProps<typeof Field>, 'value' | 'defaultValue'> & { initialValue: string }) {
  // Keep native edits intact while onChangeText updates the submitted form state.
  const [defaultValue] = useState(initialValue);
  return <Field {...props} defaultValue={defaultValue} />;
}

export function AuthScreen(props: HouseSignalViewProps) {
  const [email, setEmail] = useState(props.session?.email ?? '');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const recovering = (!!props.sessionExpired || !!props.credentialFailure) && !!props.session;
  const send = async () => {
    try { await props.onSendCode(email.trim().toLowerCase()); setSent(true); } catch { /* controller displays error */ }
  };
  return <>
    {!recovering ? <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>A little less{ '\n' }“did we already…?”</Text>
      <Body>One private place for the things you share at home.</Body>
    </View> : null}
    <Panel>
      <Heading>{sent ? 'Check your email' : recovering ? 'Reconnect your account' : 'Welcome home'}</Heading>
      <Body>{sent ? `Enter the sign-in code sent to ${email.trim()}.` : recovering ? 'Your session has expired. Sign in again to the same account to share your saved reports. They stay on this phone while you reconnect.' : 'Sign in with an email code. No password to remember, and the same method gets you back in later.'}</Body>
      {!sent ? <AuthField key="email" label="Email address" initialValue={email} onChangeText={setEmail} autoCapitalize="none"
        autoCorrect={false} spellCheck={false} smartInsertDelete={false}
        autoComplete="email" keyboardType="email-address" textContentType="emailAddress" editable={!props.busy && !recovering}
        placeholder="you@example.com" /> : <AuthField key="code" label="Email code" initialValue={code} onChangeText={setCode}
          autoCapitalize="none" autoCorrect={false} spellCheck={false} smartInsertDelete={false}
          keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" maxLength={8}
          editable={!props.busy} placeholder="Your sign-in code" />}
      {sent ? <>
        <Button title={props.busy ? 'Signing in…' : 'Sign in'} disabled={props.busy || !props.online || code.trim().length < 6}
          onPress={() => { void props.onVerifyCode(email.trim().toLowerCase(), code.trim()).catch(() => undefined); }} />
        <Button title="Send a new code" tone="secondary" disabled={props.busy || !props.online} onPress={() => { void send(); }} />
        {!recovering ? <Button title="Use a different email" tone="quiet" disabled={props.busy} onPress={() => { setSent(false); setCode(''); props.onClearMessage(); }} /> : null}
      </> : <Button title={props.busy ? 'Sending code…' : 'Send sign-in code'} disabled={props.busy || !props.online || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}
        onPress={() => { void send(); }} />}
      {!props.online ? <Caption>Connect to the internet to receive and verify a sign-in code.</Caption> : null}
      {props.credentialFailure ? <>
        <Body>Saved sign-in data could not be read. You can clear this phone’s local data and sign in again.</Body>
        <Button title="Clear damaged sign-in data" tone="danger" disabled={props.busy} onPress={() => Alert.alert('Clear this phone’s sign-in data?', 'This erases saved sign-in credentials, the downloaded household copy, and all pending or rejected changes on this phone. Accepted shared household history stays unchanged. You will need to sign in again.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Clear local data', style: 'destructive', onPress: () => { void props.onResetLocalSession().catch(() => undefined); } },
        ])} />
      </> : null}
    </Panel>
    {!recovering ? <Caption>Made for two adults in one household. Your reports are shared only with your household.</Caption> : null}
  </>;
}

export function SetupScreen(props: HouseSignalViewProps) {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [householdName, setHouseholdName] = useState('Our home');
  const [token, setToken] = useState('');
  const submit = async () => {
    try {
      if (mode === 'create') await props.onCreateHousehold(householdName.trim(), name.trim());
      else await props.onJoinHousehold(token.trim(), name.trim());
    } catch { /* controller displays error */ }
  };
  return <>
    <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>Make room{ '\n' }for your home.</Text><Body>Create your household, or join the other adult with their invitation.</Body></View>
    {props.local.accessRevoked ? <Panel><Heading>Shared access has ended</Heading><Body>Your shared copy was cleared. Queued changes were rejected and have not been shared. Reconnect to check for restored membership, or join again with a new invitation.</Body>
      {props.local.outbox.filter(entry => entry.status === 'rejected').map((entry, index) => <View key={entry.operation.id} style={styles.stack}>
        <Text style={styles.label}>Rejected change {index + 1}</Text>
        <Caption>{entry.operation.kind === 'report' ? 'Activity report' : entry.operation.kind === 'card.upsert' ? 'Card change' : entry.operation.kind === 'correct' ? 'Report correction' : 'Conflict resolution'} · queued {new Date(entry.createdAt).toLocaleString()}</Caption>
        <Caption>{entry.error ?? 'Household access ended before this change could be shared.'}</Caption>
      </View>)}
      <Caption>Creating or joining a different household clears these phone-only rejected changes. They are never uploaded automatically to a new household.</Caption>
    </Panel> : null}
    <Button title={props.syncing ? 'Checking membership…' : 'Reconnect to an existing household'} tone="secondary" disabled={props.busy || props.syncing || !props.online || props.sessionExpired}
      onPress={() => { void props.onSync().catch(() => undefined); }} />
    <Panel>
      <View style={styles.row}>
        <Button title="Create household" tone={mode === 'create' ? 'primary' : 'quiet'} selected={mode === 'create'} disabled={props.busy} onPress={() => setMode('create')} />
        <Button title="Join household" tone={mode === 'join' ? 'primary' : 'quiet'} selected={mode === 'join'} disabled={props.busy} onPress={() => setMode('join')} />
      </View>
      <Field label="Your name in reports" value={name} onChangeText={setName} maxLength={60} autoComplete="given-name" editable={!props.busy} placeholder="How you are known at home" />
      {mode === 'create' ? <Field label="Household name" value={householdName} onChangeText={setHouseholdName} maxLength={80} editable={!props.busy} />
        : <Field label="Invitation code" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} editable={!props.busy} placeholder="Paste the code you received" hint="Invitations expire after 24 hours and can be used once." />}
      <Button title={props.busy ? 'Connecting…' : mode === 'create' ? 'Create our household' : 'Accept invitation'}
        disabled={props.busy || !props.online || props.sessionExpired || !name.trim() || !(mode === 'create' ? householdName.trim() : token.trim())} onPress={() => { void submit(); }} />
      {!props.online ? <Caption>Connect to the internet to set up shared access.</Caption> : null}
    </Panel>
    <Caption>Signed in as {props.session?.email}. Joining shares household reports with the other member.</Caption>
    <Button title="Sign out and clear this phone" tone="quiet" disabled={props.busy} onPress={() => Alert.alert('Sign out of this phone?', 'The local sign-in session and phone-only changes will be removed. Accepted shared history stays with its household.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => { void props.onSignOut().catch(() => undefined); } },
    ])} />
    <Button title="Delete my account" tone="danger" disabled={props.busy || !props.online || props.sessionExpired} onPress={() => Alert.alert('Delete your account?', 'This permanently removes your sign-in account. Reports you previously shared retain their facts with anonymous attribution.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Delete account', style: 'destructive', onPress: () => { void props.onDeleteAccount().catch(() => undefined); } },
    ])} />
  </>;
}
