/** Portable boundary used by the Edge runtime and request-level tests. */
export interface DeletionAdmin {
  auth: {
    getUser(token: string): PromiseLike<{
      data: { user: { id: string } | null };
      error: unknown | null;
    }>;
    admin: { deleteUser(id: string): PromiseLike<{ error: unknown | null }> };
  };
  rpc(name: 'hs_prepare_account_deletion', args: { p_user_id: string }): PromiseLike<{
    error: { code?: string } | null;
  }>;
}

/** Deleting an account needs an email-code sign-in on this session no older than this. */
export const RECENT_SIGN_IN_SECONDS = 600;

export function createAccountDeletionHandler(dependencies: { createAdmin: () => DeletionAdmin | null; now?: () => number }) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      return Response.json({ error: 'Use POST.' }, { status: 405, headers: { Allow: 'POST' } });
    }
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '');
    if (!bearer) return Response.json({ error: 'Sign in again.' }, { status: 401 });
    let body: unknown;
    try { body = await request.json(); }
    catch { return Response.json({ error: 'Confirm account deletion.' }, { status: 400 }); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || !('confirm' in body) || body.confirm !== true) {
      return Response.json({ error: 'Confirm account deletion.' }, { status: 400 });
    }

    let prepared = false;
    try {
      const admin = dependencies.createAdmin();
      if (!admin) return Response.json({ error: 'Account deletion is unavailable.' }, { status: 503 });
      // Auth verifies the supplied token; request JSON can never select the account.
      const { data: { user }, error: authError } = await admin.auth.getUser(bearer[1]);
      if (authError || !user) return Response.json({ error: 'Sign in again.' }, { status: 401 });
      // Only read after Auth has verified the token. A stolen long-lived session cannot erase the account.
      const signedInAt = newestSignIn(bearer[1]);
      if (signedInAt === null || (dependencies.now ?? Date.now)() / 1000 - signedInAt > RECENT_SIGN_IN_SECONDS) {
        return Response.json({ error: 'Sign in again to confirm account deletion.', code: 'reauthentication_required' }, { status: 401 });
      }
      const { error: cleanupError } = await admin.rpc('hs_prepare_account_deletion', { p_user_id: user.id });
      if (cleanupError) {
        return Response.json({ error: cleanupError.code === '22023'
          ? 'Delete your household before deleting its owner account.'
          : 'Account deletion could not be prepared. Please try again.' }, { status: 409 });
      }
      prepared = true;
      const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
      if (deleteError) return partialFailure();
      return Response.json({ deleted: true });
    } catch {
      // Transport failures and unexpected provider errors never expose secrets,
      // account details, raw request data or internal database messages.
      if (prepared) return partialFailure();
      return Response.json({ error: 'Account deletion could not be completed. Please try again.' }, { status: 503 });
    }
  };
}

function partialFailure(): Response {
  return Response.json({ error: 'Shared access is stopped. Retry to finish account deletion.' }, { status: 503 });
}

/** Newest authentication time (epoch seconds) in the session's `amr` claim; it does not move on token refresh. */
function newestSignIn(token: string): number | null {
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const methods: unknown = claims && typeof claims === 'object' && 'amr' in claims ? claims.amr : null;
    if (!Array.isArray(methods)) return null;
    const times = methods.map((method: unknown) => method && typeof method === 'object' && 'timestamp' in method ? method.timestamp : null)
      .filter((time): time is number => typeof time === 'number' && Number.isFinite(time));
    return times.length ? Math.max(...times) : null;
  } catch { return null; }
}
