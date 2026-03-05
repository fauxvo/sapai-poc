import { useCallback } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { useAppAuth } from '../../../lib/auth';

const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

/**
 * Returns a function that retrieves the current auth token.
 *
 * Priority:
 * 1. Clerk token (when Clerk is configured)
 * 2. App auth token (simple password JWT)
 * 3. undefined (no auth — local dev)
 *
 * Note: clerkEnabled is a build-time constant (import.meta.env), so the
 * conditional hook call order is stable across renders.
 */
export function useAuthToken(): () => Promise<string | undefined> {
  const clerkAuth = clerkEnabled ? useAuth() : null;
  const appAuth = useAppAuth();

  return useCallback(async () => {
    // Priority 1: Clerk
    if (clerkAuth) {
      const token = await clerkAuth.getToken();
      return token ?? undefined;
    }

    // Priority 2: App auth
    if (appAuth.token) {
      return appAuth.token;
    }

    // No auth configured
    return undefined;
  }, [clerkAuth, appAuth.token]);
}
