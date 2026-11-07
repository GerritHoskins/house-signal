import { createClient } from 'npm:@supabase/supabase-js@2.119.0';

// JWT validation is performed explicitly so publishable-key clients and current
// Supabase signing keys work. Never trust a userId supplied in the request body.
Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return Response.json({ error: 'Use POST.' }, { status: 405 });
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return Response.json({ error: 'Sign in again.' }, { status: 401 });
  let body: { confirm?: boolean };
  try { body = await request.json(); }
  catch { return Response.json({ error: 'Confirm account deletion.' }, { status: 400 }); }
  if (body?.confirm !== true) return Response.json({ error: 'Confirm account deletion.' }, { status: 400 });
  const url = Deno.env.get('SUPABASE_URL');
  const adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !adminKey) return Response.json({ error: 'Account deletion is unavailable.' }, { status: 503 });
  const admin = createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await admin.auth.getUser(authorization.slice(7));
  if (authError || !user) return Response.json({ error: 'Sign in again.' }, { status: 401 });
  const { error: cleanupError } = await admin.rpc('hs_prepare_account_deletion', { p_user_id: user.id });
  if (cleanupError) {
    return Response.json({ error: cleanupError.code === '22023'
      ? 'Delete your household before deleting its owner account.'
      : 'Account deletion could not be prepared. Please try again.' }, { status: 409 });
  }
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) return Response.json({ error: 'Shared access is stopped. Retry to finish account deletion.' }, { status: 503 });
  return Response.json({ deleted: true });
});
