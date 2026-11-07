import type { SecureDriver } from './secureStorage';

export interface ResetSessionOptions {
  storage: SecureDriver;
  authKey: string;
  knownUserId?: string | null;
  clearLocalData: () => Promise<void>;
  finishSupabaseSignOut: () => Promise<void>;
}
export interface SessionResetFailure { step: string; error: unknown }
export class SessionResetError extends AggregateError {
  constructor(readonly failures: readonly SessionResetFailure[]) {
    super(failures.map(failure => failure.error), 'Local sign-out is incomplete. Some data could not be cleared. Retry when device storage is available.');
    this.name = 'SessionResetError';
  }
}

const validUserId = (value: unknown): value is string => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/**
 * Explicit local sign-out for a damaged session. Supabase must not read the auth
 * value until its known storage keys have been erased. Callers stop sync first
 * and report success only after this promise resolves.
 */
export async function resetDamagedSession(options: ResetSessionOptions): Promise<void> {
  const { storage, authKey, clearLocalData, finishSupabaseSignOut } = options;
  if (!/^[a-zA-Z0-9._-]+$/.test(authKey)) throw new Error('The authentication storage key is invalid.');
  if (options.knownUserId != null && !validUserId(options.knownUserId)) throw new Error('The local account identifier is invalid.');
  const failures: SessionResetFailure[] = [];
  const attempt = async (step: string, work: () => Promise<void>): Promise<boolean> => {
    try { await work(); return true; }
    catch (error) { failures.push({ step, error }); return false; }
  };
  const users = new Set<string>();
  if (options.knownUserId) users.add(options.knownUserId);
  let identityKnown = true;
  try {
    const saved = await storage.getItem('active-person');
    if (saved !== null) {
      const parsed: unknown = JSON.parse(saved);
      if (!parsed || typeof parsed !== 'object' || !('userId' in parsed) || !validUserId(parsed.userId))
        throw new Error('The saved account identity is incomplete.');
      users.add(parsed.userId);
    }
  } catch (error) {
    // The caller can recover this identifier from SQLite before clearing it.
    // Missing auth/session chunks are never read and do not block erasure.
    if (!options.knownUserId) {
      identityKnown = false;
      failures.push({ step: 'account identity lookup', error });
    }
  }

  await attempt('authentication credentials', () => storage.removeItem(authKey));
  await attempt('authentication user', () => storage.removeItem(`${authKey}-user`));
  await attempt('authentication code verifier', () => storage.removeItem(`${authKey}-code-verifier`));

  let householdPointersRemoved = identityKnown;
  for (const userId of users) {
    const removed = await attempt('household pointer', () => storage.removeItem(`household.${userId}`));
    if (!removed) householdPointersRemoved = false;
  }
  if (householdPointersRemoved) {
    // These can be attempted independently. If a household pointer failed above,
    // retain its identity sources so restart/retry cannot strand its remaining chunks.
    await attempt('active account identity', () => storage.removeItem('active-person'));
    await attempt('local household records', clearLocalData);
  }
  if (failures.length) throw new SessionResetError(failures);
  await attempt('authentication sign-out', finishSupabaseSignOut);
  if (failures.length) throw new SessionResetError(failures);
}
