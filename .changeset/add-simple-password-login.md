---
"@sapai-poc/api": minor
"@sapai-poc/dashboard": minor
---

Add simple password-based JWT authentication for PoC deployment gating

**API:**
- New `APP_PASSWORD` and `AUTH_SECRET` env vars — when both set, all API/SAP/reference/docs routes require a Bearer JWT token
- `POST /api/auth/login` — validates shared password (timing-safe comparison), returns 24h JWT
- `GET /api/auth/session` — validates current token with defensive `jwtPayload` check
- `appAuth` middleware with cached JWT instance, skipped in dev mode (env vars unset)
- Login rate limiting — 5 attempts per 60s per IP to prevent brute-forcing
- Auth routes appear in OpenAPI spec at `/docs`

**Dashboard:**
- `AuthProvider` context with login/logout/session-check, localStorage persistence
- Login page with password form, error handling, and redirect support
- `_authenticated` layout route with `beforeLoad` guard — redirects unauthenticated users to `/login`
- Nav bar with "Sign out" button moved into authenticated layout (hidden on login page)
- `useAuthToken` hook updated with app auth as priority 2 (between Clerk and no-auth)
- Open redirect protection: validates redirect is a relative, non-protocol-relative path
- Type-safe search params via `validateSearch` on login route
- `RouterContext` extracted to `lib/router-context.ts` for clean dependency direction

**Design:** Auth is fully opt-in. When `APP_PASSWORD`/`AUTH_SECRET` are unset, everything works as before (open access). Swapping to Clerk/Auth0 later only requires changing the token verification layer.
