import 'react-native-url-polyfill/auto';
import { createClient, processLock } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { createSecureSessionStorage } from './secureStorage';

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const secureStorage = createSecureSessionStorage({
  getItem: key => SecureStore.getItemAsync(key, options),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
  removeItem: key => SecureStore.deleteItemAsync(key, options),
}, Crypto.randomUUID);

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const configurationError = !url || !key
  ? 'Add your Supabase project URL and publishable key to .env, then rebuild the app.'
  : !/^https:\/\/[^/]+\/?$/.test(url)
    ? 'Supabase must use an HTTPS project URL.'
    : null;

// Explicit key lets the recovery flow erase damaged credentials without reading them.
export const authStorageKey = configurationError ? null : `sb-${new URL(url!).hostname.split('.')[0]}-auth-token`;

export const supabase = configurationError ? null : createClient(url!, key!, {
  auth: {
    storage: secureStorage,
    storageKey: authStorageKey!,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    lock: processLock,
  },
});
