import React from 'react';
import { Alert, Share, Text, View } from 'react-native';
import { Body, Button, Caption, Heading, Panel, Tag, styles } from './components';
import { dateTime } from './format';
import type { HouseSignalViewProps } from './types';

function confirm(title: string, message: string, actionTitle: string, action: () => Promise<void>) {
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: actionTitle, style: 'destructive', onPress: () => { void action().catch(() => undefined); } }]);
}

export function HouseholdSettings(props: HouseSignalViewProps) {
  const snapshot = props.local.snapshot;
  if (!snapshot) return null;
  const owner = snapshot.household.ownerId === props.session?.userId;
  const remoteDisabled = props.busy || !props.online || props.sessionExpired;
  const pending = props.local.outbox.filter(entry => entry.status === 'pending').length;
  return <>
    <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>Your shared space.</Text><Body>{snapshot.household.name}</Body></View>
    <Panel>
      <Heading>Two people. One household.</Heading>
      {snapshot.members.map(member => <View key={member.id} style={styles.stack}>
        <View style={styles.spread}><Text style={styles.label}>{member.displayName}{member.id === props.session?.userId ? ' (you)' : ''}</Text><Tag text={member.role === 'owner' ? 'Owner' : 'Member'} /></View>
        {owner && member.id !== props.session?.userId ? <Button title={`Remove ${member.displayName}`} tone="quiet" disabled={remoteDisabled}
          onPress={() => confirm(`Remove ${member.displayName}?`, 'New shared access and uploads will be blocked. Their earlier reports stay in the household. A phone that stays offline can retain its old local copy until it reconnects.', 'Remove member', () => props.onRemoveMember(member.id))} /> : null}
      </View>)}
      <Caption>Both members can record and correct reports, create cards, and export shared history. The owner manages invitations, membership, and household deletion.</Caption>
    </Panel>
    {owner ? <Panel>
      <Heading>Invite your other person</Heading>
      <Body>Share a one-use invitation privately. It expires after 24 hours.</Body>
      <Button title="Create invitation" disabled={remoteDisabled || snapshot.members.length >= 2} onPress={() => { void props.onInvite().catch(() => undefined); }} />
      {snapshot.members.length >= 2 ? <Caption>This household already has two members.</Caption> : null}
      {props.invitation ? <>
        <Text style={styles.label}>Invitation code</Text><Text selectable style={styles.code}>{props.invitation.token}</Text>
        <Caption>Expires {dateTime(props.invitation.expiresAt)}</Caption>
        <Button title="Share invitation" tone="secondary" onPress={() => { void Share.share({ message: `Join our private HouseSignal household with this invitation code:\n\n${props.invitation?.token}\n\nIt expires ${dateTime(props.invitation?.expiresAt ?? null)} and can be used once.` }).catch(() => Alert.alert('Could not open sharing', 'You can select and copy the invitation code instead.')); }} />
      </> : null}
      <Button title="Revoke outstanding invitations" tone="quiet" disabled={remoteDisabled} onPress={() => confirm('Revoke invitations?', 'Unused invitation codes will stop working. You can create a new invitation afterwards.', 'Revoke invitations', props.onRevokeInvites)} />
    </Panel> : null}
    <Panel>
      <Heading>Your household records</Heading>
      <Body>Export an up-to-date copy of the accepted shared history, including who reported it, times, and correction references.</Body>
      <Button title="Export household history" tone="secondary" disabled={remoteDisabled} onPress={() => { void props.onExport().catch(() => undefined); }} />
      <Caption>Pending or rejected phone-only changes are not in the export. Exports do not include sign-in details or invitation codes. Keep exported files private.</Caption>
    </Panel>
    <Panel>
      <Heading>Access & local data</Heading>
      <Body>Signed in as {props.session?.email}.</Body>
      <Button title="Sign out and clear this phone" tone="quiet" disabled={props.busy} onPress={() => confirm('Sign out of this phone?', `The downloaded household copy and sign-in session will be removed from this phone.${pending ? ` ${pending} pending ${pending === 1 ? 'change has' : 'changes have'} not been shared and will be lost.` : ''} Accepted shared history stays in the household.`, 'Sign out', props.onSignOut)} />
      {!owner ? <Button title="Leave household" tone="danger" disabled={remoteDisabled} onPress={() => confirm('Leave this household?', 'Your access ends and this phone’s household copy is cleared. Earlier shared reports stay with the household. This does not delete your account. Unshared changes will be lost.', 'Leave household', props.onLeave)} /> : <Caption>As the owner, delete the household before leaving or deleting your account.</Caption>}
      <Caption>Removing access cannot erase a phone that never reconnects. Local records rely on your phone’s security and are cleared at sign-out or when removal is detected.</Caption>
    </Panel>
    <Panel>
      <Heading>Permanent deletion</Heading>
      {owner ? <>
        <Body>Delete the household to remove its shared cards, history, invitations, and memberships for both adults.</Body>
        <Button title="Delete household and its records" tone="danger" disabled={remoteDisabled} onPress={() => confirm('Permanently delete this household?', 'This removes the shared cards, reports, correction history, invitations, and memberships for both adults. The other phone clears its copy when it reconnects. Existing exports and indefinitely offline copies cannot be recalled. This cannot be undone.', 'Delete household', props.onDeleteHousehold)} />
      </> : null}
      <Body>Deleting your account removes your sign-in account. Facts you shared with the household remain, attributed to “Deleted member”.</Body>
      <Button title="Delete my account" tone="danger" disabled={remoteDisabled || owner} onPress={() => confirm('Permanently delete your account?', 'You will lose access and your sign-in account will be deleted. Your earlier shared activity remains with anonymous attribution. This phone’s cached data and unshared changes will be removed. This cannot be undone.', 'Delete account', props.onDeleteAccount)} />
    </Panel>
    {!props.online ? <Caption>Membership changes, invitations, exports, and deletion need an internet connection.</Caption> : null}
  </>;
}
