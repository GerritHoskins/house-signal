import React, { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Caption, ConfirmDialog, Disclosure, Heading, ScreenTitle, colors, styles } from './components';
import { dateTime } from './format';
import { localLossMessage, remoteActionReason } from './accessState';
import type { HouseSignalViewProps } from './types';

interface Confirmation { title: string; message: string; confirmLabel: string; action(): Promise<void> }

export function HouseholdSettings(props: HouseSignalViewProps & { focusKey?: string | null }) {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [sharingError, setSharingError] = useState<string | null>(null);
  const snapshot = props.local.snapshot;
  if (!snapshot) return null;
  const owner = snapshot.household.ownerId === props.session?.userId;
  const remoteReason = remoteActionReason(props);
  const remoteDisabled = props.busy || !!remoteReason;
  const confirm = (title: string, message: string, confirmLabel: string, action: () => Promise<void>) => setConfirmation({ title, message, confirmLabel, action });
  const shareInvitation = async () => {
    const invitation = props.invitation;
    if (!invitation || props.busy) return;
    setSharingError(null);
    try {
      await Share.share({ message: 'Join our private HouseSignal household with this invitation code:\n\n' + invitation.token + '\n\nIt expires ' + dateTime(invitation.expiresAt) + ' and can be used once.' });
    } catch { setSharingError('Could not open sharing. You can select and copy the invitation code instead.'); }
  };
  return <>
    <View style={styles.header}>
      <ScreenTitle focusKey={props.focusKey}>Your household</ScreenTitle>
      <Caption>{snapshot.household.name} · {snapshot.members.length} of 2 adults</Caption>
    </View>
    <View style={settingsStyles.people}>
      {snapshot.members.map(member => <View key={member.id} style={settingsStyles.person}>
        <View style={[settingsStyles.avatar, member.role !== 'owner' && settingsStyles.memberAvatar]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[settingsStyles.initial, member.role !== 'owner' && settingsStyles.memberInitial]}>{member.displayName.slice(0, 1).toLocaleUpperCase()}</Text>
        </View>
        <View style={settingsStyles.personName}><Text style={styles.label}>{member.displayName}{member.id === props.session?.userId ? ' · you' : ''}</Text><Caption>{member.role === 'owner' ? 'Household owner' : 'Household member'}</Caption></View>
        {owner && member.id !== props.session?.userId ? <View style={settingsStyles.remove}><Button title="Remove…" tone="quiet" disabled={remoteDisabled} accessibilityLabel={'Remove ' + member.displayName}
          onPress={() => confirm('Remove ' + member.displayName + '?', 'New shared access and uploads will be blocked. Their earlier reports stay in the household. A phone that stays offline can retain its old local copy until it reconnects.', 'Remove member', () => props.onRemoveMember(member.id))} /></View> : null}
      </View>)}
    </View>
    {snapshot.members.length < 2 ? <Caption>There is room for one other adult.</Caption> : null}
    <View style={settingsStyles.section}>
      <Heading>Sharing your space</Heading>
      {owner ? <>
        <Button title="Create invitation" tone="quiet" disabled={remoteDisabled || snapshot.members.length >= 2} onPress={() => { void props.onInvite().catch(() => undefined); }} />
        <Caption>{snapshot.members.length >= 2 ? 'Your household is full. It supports two adults.' : remoteReason ?? 'An invitation can be used once and expires after 24 hours.'}</Caption>
        {props.invitation ? <View style={settingsStyles.invitation}>
          <Text style={styles.label}>Existing invitation</Text><Text selectable style={styles.code}>{props.invitation.token}</Text>
          <Caption>Single use · expires {dateTime(props.invitation.expiresAt)}</Caption>
          <Button title="Share existing invitation" tone="secondary" disabled={props.busy} onPress={() => { void shareInvitation(); }} />
          <Caption>You can share or copy this code while offline.</Caption>
          {sharingError ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorText}>{sharingError}</Text> : null}
        </View> : null}
        <Disclosure title="About invitations">
          <Body>Only the owner can create or revoke invitations. A household has room for two adults, and an invitation needs an empty seat.</Body>
          <Button title="Revoke outstanding invitations" tone="quiet" disabled={remoteDisabled} onPress={() => confirm('Revoke invitations?', 'Unused invitation codes will stop working. Shared reports and household members stay unchanged. You can create a new invitation when there is an empty seat.', 'Revoke invitations', props.onRevokeInvites)} />
          {remoteReason ? <Caption>{remoteReason} Creating or revoking invitations needs an active connection and sign-in.</Caption> : null}
        </Disclosure>
      </> : <Body>The household owner manages invitations and membership. Both adults can record and correct reports, create cards, and export shared history.</Body>}
      {remoteReason && owner && snapshot.members.length >= 2 ? <Caption>{remoteReason} Membership changes need an active connection and sign-in.</Caption> : null}
    </View>
    <View style={settingsStyles.section}>
      <Heading>Your shared history</Heading>
      <Button title="Export accepted history" tone="quiet" disabled={remoteDisabled} onPress={() => { void props.onExport().catch(() => undefined); }} />
      <Body>Share an up-to-date JSON file of accepted household history, including report times, attribution and correction links.</Body>
      <Caption>Phone-only changes and invitation secrets are excluded. This is not backup or restore.</Caption>
      {remoteReason ? <Caption>{remoteReason} Export needs an active connection and sign-in.</Caption> : null}
    </View>
    <View style={settingsStyles.section}>
      <Heading>Account & access</Heading>
      <Caption>Signed in as {props.session?.email}.</Caption>
      <Button title="Sign out of this phone" tone="quiet" disabled={props.busy} onPress={() => confirm('Sign out of this phone?', localLossMessage(props.local.outbox.length), 'Sign out', props.onSignOut)} />
      <Caption>Removes the local household copy and all phone-only changes after a warning.</Caption>
      {!owner ? <>
        <Button title="Leave household" tone="danger" disabled={remoteDisabled} onPress={() => confirm('Leave this household?', 'Your access ends and this phone’s household copy is cleared. Earlier shared reports stay with the household. This does not delete your account. All phone-only changes, including rejected attempts, will be lost.', 'Leave household', props.onLeave)} />
        <Caption>Leaving ends access without deleting your account or anonymizing earlier reports.</Caption>
      </> : <>
        <Button title="Delete household" tone="danger" disabled={remoteDisabled} onPress={() => confirm('Permanently delete this household?', 'This removes the shared cards, reports, correction history, invitations, and memberships for both adults. The other phone clears its copy when it reconnects. Existing exports and indefinitely offline copies cannot be recalled. This cannot be undone.', 'Delete household', props.onDeleteHousehold)} />
        <Caption>Erases shared records for both adults. Existing exports and offline copies cannot be recalled right away.</Caption>
      </>}
      <Button title="Delete account" tone="danger" disabled={remoteDisabled || owner} onPress={() => confirm('Permanently delete your account?', 'You will lose access and your sign-in account will be deleted. Your earlier shared facts and correction links remain, attributed to “Deleted member”. This phone’s cached data and all phone-only changes will be removed. This cannot be undone.', 'Delete account', props.onDeleteAccount)} />
      <Caption>{owner ? 'The owner must delete the household before deleting their account.' : 'Account deletion keeps earlier shared facts and correction links, attributed to “Deleted member”.'}</Caption>
      {remoteReason ? <Caption>{remoteReason} Account and household administration needs an active connection and sign-in.</Caption> : null}
    </View>
    <ConfirmDialog visible={confirmation !== null} title={confirmation?.title ?? ''} message={confirmation?.message ?? ''} confirmLabel={confirmation?.confirmLabel ?? 'Confirm'}
      danger busy={props.busy} onConfirm={confirmation?.action ?? (() => Promise.resolve())} onCancel={() => setConfirmation(null)} />
  </>;
}

const settingsStyles = StyleSheet.create({
  people: { gap: 0 },
  person: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center', paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: colors.line },
  personName: { flexBasis: 150, flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 3 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  memberAvatar: { backgroundColor: colors.paper, borderWidth: 1.5, borderColor: colors.primary },
  initial: { color: colors.paper, fontSize: 16, fontWeight: '700' },
  memberInitial: { color: colors.primary },
  remove: { flexShrink: 1 },
  section: { gap: 12, paddingTop: 24, borderTopColor: colors.line, borderTopWidth: 1 },
  invitation: { gap: 12, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line, padding: 16, borderRadius: 14 },
});
