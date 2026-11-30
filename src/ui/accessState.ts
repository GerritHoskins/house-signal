import type { OutboxEntry } from '../domain/types';

export type SetupMode = 'create' | 'join';
export interface SetupValues { mode: SetupMode; name: string; householdName: string; token: string }
export type SetupField = 'name' | 'householdName' | 'token';
export type SetupRequest = SetupValues & { retainedCount: number };

/** Resolve submitted values once so a confirmation cannot change its subject. */
export function prepareSetup(values: SetupValues, outbox: readonly OutboxEntry[]):
  { request: SetupRequest; error?: never } | { request?: never; error: { field: SetupField; message: string } } {
  const name = values.name.trim();
  const householdName = values.householdName.trim();
  const token = values.token.trim();
  if (!name || name.length > 60) return { error: { field: 'name', message: 'Enter the name shown with your reports, up to 60 characters.' } };
  if (values.mode === 'create' && (!householdName || householdName.length > 80)) return { error: { field: 'householdName', message: 'Enter a household name, up to 80 characters.' } };
  if (values.mode === 'join' && !token) return { error: { field: 'token', message: 'Enter the invitation code from the household owner.' } };
  return { request: { mode: values.mode, name, householdName, token, retainedCount: outbox.length } };
}

/** Every retained status is local evidence; none may silently cross a household boundary. */
export function householdSwitchMessage(count: number): string {
  return `Creating or joining a household clears ${count === 1 ? 'the 1 retained change' : `all ${count} retained changes`} from this phone. They were not shared and cannot be recovered here after switching. They will never be uploaded to the new household.`;
}

export function remoteActionReason({ online, sessionExpired, credentialFailure }: {
  online: boolean; sessionExpired?: boolean; credentialFailure?: boolean;
}): string | null {
  if (credentialFailure) return 'Reconnect your account or clear the damaged sign-in data before continuing.';
  if (sessionExpired) return 'Reconnect the same account before continuing.';
  if (!online) return 'Connect to the internet to continue.';
  return null;
}

export function localLossMessage(count: number): string {
  return `The downloaded household copy and sign-in session will be removed from this phone.${count ? ` All ${count} phone-only ${count === 1 ? 'change will' : 'changes will'} be lost, including any rejected attempts.` : ''} Accepted shared history stays in the household.`;
}

/** Returns the trimmed sign-in code, or null. Eight digits are issued now; six-digit codes are still accepted. */
export function signInCode(value: string): string | null {
  const code = value.trim();
  return /^\d{6,8}$/.test(code) ? code : null;
}
