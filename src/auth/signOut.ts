import { isAuthApiError, isAuthRetryableFetchError } from '@supabase/supabase-js';

interface LocalAuth {
  signOut(options: { scope: 'local' }): Promise<{ error: unknown }>;
  getSession(): Promise<{ data: { session: unknown | null }; error: unknown }>;
}

/** Call only after household records and identity pointers were cleared successfully. */
export async function signOutLocally(auth: LocalAuth): Promise<{ serverSignOutUnconfirmed: boolean }> {
  // Do not catch thrown errors: credential removal can fail after removing the
  // main session key, while other credential chunks still require cleanup.
  const result = await auth.signOut({ scope: 'local' });
  if (!result.error) return { serverSignOutUnconfirmed: false };

  // These errors come from the remote Auth request. Unknown/storage failures
  // must never become a successful sign-out merely because getSession is empty.
  if (!isAuthApiError(result.error) && !isAuthRetryableFetchError(result.error)) throw result.error;
  const checked = await auth.getSession();
  if (checked.error) throw checked.error;
  if (checked.data.session !== null) {
    throw new Error('Local sign-out is incomplete. The saved session could not be cleared. Retry when device storage is available.');
  }
  return { serverSignOutUnconfirmed: true };
}
