---
id: ADR-0003
title: Refresh the Convex JWT cookie on SSR when a Better Auth session cookie is present
status: accepted
date: 2026-12-31
deciders: [Brookes]
related: [ADR-0002]
supersedes:
superseded_by:
---

# ADR-0003: Refresh the Convex JWT cookie on SSR when a Better Auth session cookie is present

## Context

`@convex-dev/better-auth` (0.12.7) intentionally clears the `better-auth.convex_jwt` / `__Secure-better-auth.convex_jwt` cookie on every `/sign-in`, `/sign-up`, and `/callback` response (in `dist/plugins/convex/index.js`, so two-factor or other post-hooks can cancel a pending sign-in before a JWT is issued). It only re-sets the `convex_jwt` cookie on a subsequent `/api/auth/convex/token` or `/get-session` call.

Per `ADR-0002`, `src/hooks.server.ts` resolves `event.locals.user` via `api.auth.getCurrentUser`, and `src/routes/+layout.server.ts` (using `decideSessionRedirect`) gates protected routes on `locals.user != null`.

Immediately after email sign-in (`await goto(redirectTo)`) or Google OAuth (`/api/auth/callback/google` redirecting to `callbackURL`), the browser navigates to the target route carrying a valid Better Auth `session_token` cookie while `convex_jwt` has just been cleared (`maxAge: 0`). Because `hooks.server.ts` previously only read `getToken(event.cookies)` (`convex_jwt`), `token` was `undefined`, `locals.user` was `null`, and the layout guard redirected the signed-in user back to `/login`. The same failure occurs whenever the 15-minute `convex_jwt` cookie expires while the 7-day Better Auth session cookie remains valid.

## Options considered

1. **Fetch a token on the client before navigating in `/login`.** Could call `authClient.convex.token()` after `signIn.email` / `signUp.email`, but cannot intercept the browser redirect from `/api/auth/callback/google` to `callbackURL`, and does not recover when the 15-minute `convex_jwt` expires between page loads.
2. **Instantiate `createAuth()` in the SvelteKit Worker to mint tokens directly.** Avoids an HTTP round-trip, but `better-auth` uses `AsyncLocalStorage` patterns and Convex database adapters that only run inside the Convex deployment runtime (`docs/AUTH-README.md`).
3. **Refresh `convex_jwt` in `src/hooks.server.ts` from `{PUBLIC_CONVEX_SITE_URL}/api/auth/convex/token` when the JWT cookie is missing, expired, or rejected and a Better Auth session cookie is present.** Checks the incoming `convex_jwt` cookie first (decoding `exp` locally to skip expired or malformed tokens without a Convex round-trip). When no usable JWT cookie is present (or `getCurrentUser` fails on a cached cookie) and `getSessionCookie(event.request.headers)` is present on a non-`/api/auth` request, fetches `/api/auth/convex/token` with forwarded auth headers, sets `better-auth.convex_jwt` (or `__Secure-better-auth.convex_jwt` on HTTPS) on `event.cookies`, and resolves `locals.user` via `api.auth.getCurrentUser`.

## Decision

Option 3. `src/hooks.server.ts` (`resolveServerSession`) validates the incoming `convex_jwt` cookie and, when it is missing, expired, or rejected while a Better Auth session cookie is present, exchanges the session cookie for a fresh Convex JWT via `{PUBLIC_CONVEX_SITE_URL}/api/auth/convex/token` and persists it on `event.cookies` before running `api.auth.getCurrentUser` and `withServerConvexToken`.

## Consequences

- Signing in with Google OAuth or email/password lands directly on the redirect target (`/list` by default) on the first request without bouncing back to `/login`.
- Requests whose 15-minute `convex_jwt` cookie has expired while the Better Auth session cookie is still valid transparently refresh the JWT cookie and stay signed in during SSR.
- Anonymous requests (no session cookie and no valid JWT cookie) and requests with a garbage `convex_jwt` cookie (and no session cookie) perform zero network calls and resolve `locals.user = null` and `locals.token = undefined` so `getAuthState().isAuthenticated` is `false`.
- Token endpoint failures or network errors degrade gracefully to `{ token: undefined, user: null }` without throwing a 500.
- Plain HTTP local development (`http://localhost:5173`) sets `better-auth.convex_jwt` (`secure: false`), while HTTPS production and preview Workers set `__Secure-better-auth.convex_jwt` (`secure: true`).

## Evidence

- `@convex-dev/better-auth` 0.12.7 `dist/plugins/convex/index.js` lines 174–228 (`JWT_COOKIE_NAME` cleared on `/sign-in`, `/sign-up`, `/callback`).
- Unit tests in `src/hooks.server.test.ts`.
