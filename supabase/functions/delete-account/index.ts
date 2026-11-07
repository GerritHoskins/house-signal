import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { createAccountDeletionHandler } from './handler.ts';

// JWT validation is performed explicitly so publishable-key clients and current
// Supabase signing keys work. Never trust a userId supplied in the request body.
Deno.serve(createAccountDeletionHandler({
  createAdmin: () => {
    const url = Deno.env.get('SUPABASE_URL');
    const adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !adminKey) return null;
    return createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false } });
  },
}));
