import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

// TODO: Move token to httpOnly cookie for XSS protection (see GitHub issue)
const TOKEN_KEY = 'sapai_poc_auth_token';

/** Read token from whichever store holds it (localStorage = remembered, sessionStorage = session-only). */
function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY);
}

interface AuthContextValue {
  token: string | null;
  isAuthenticated: boolean;
  login: (password: string, rememberMe?: boolean) => Promise<void>;
  logout: () => void;
  checkSession: () => Promise<boolean>;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(getStoredToken);
  const [isLoading, setIsLoading] = useState(!!getStoredToken());

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }, []);

  const checkSession = useCallback(async (): Promise<boolean> => {
    const stored = getStoredToken();
    if (!stored) return false;

    try {
      const res = await fetch(`${API_BASE}/api/auth/session`, {
        headers: { Authorization: `Bearer ${stored}` },
      });
      if (res.ok) {
        setToken(stored);
        return true;
      }
      // Token expired or invalid
      logout();
      return false;
    } catch {
      // Network error — don't clear the token; the server hasn't rejected it.
      // We'll re-validate on the next successful request.
      return false;
    }
  }, [logout]);

  const login = useCallback(async (password: string, rememberMe?: boolean) => {
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, rememberMe }),
    });

    const json = await res.json();

    if (!res.ok || !json.success) {
      throw new Error(json.error ?? 'Login failed');
    }

    const newToken = json.data.token as string;
    const storage = rememberMe ? localStorage : sessionStorage;
    storage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
  }, []);

  // Validate stored token on mount
  useEffect(() => {
    if (token) {
      checkSession().finally(() => setIsLoading(false));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <AuthContext.Provider
      value={{
        token,
        isAuthenticated: !!token,
        login,
        logout,
        checkSession,
        isLoading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAppAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAppAuth must be used within AuthProvider');
  return ctx;
}
