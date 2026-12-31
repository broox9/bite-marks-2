---
id: ADR-0003
title: Drop a Convex JWT from the rest of the request when user resolution fails
status: proposed
date: 2026-12-31
deciders: [Brookes]
related: [ADR-0002, BITE-MARKS-2-2J]
supersedes:
superseded_by:
---

# ADR-0003: Drop a Convex JWT from the rest of the request when user resolution fails

## Context

`src/hooks.server.ts` reads the Better Auth Convex JWT cookie and calls `auth.getCurrentUser` to populate `locals.user`. ADR-0002 already treats `locals.user` as the session source of truth: a missing, expired, or unresolvable cookie yields `locals.user === null`.

The same hook also stored the cookie token in AsyncLocalStorage for the whole request. `createConvexHttpClient()` attaches that token to every later Convex call. Convex rejects a malformed JWT, a JWT with no `iss` claim, or a JWT whose JWKS cannot be fetched, even when the query itself allows anonymous access. Public SSR loads such as `/all-spots` (`places:getAll`) then throw `InvalidAuthHeader` and return 500.

Sentry issue `BITE-MARKS-2-2J` is that `InvalidAuthHeader` error. One matching message is `Missing issuer claim ('iss') in JWT payload`.

## Options considered

1. **Keep forwarding the cookie token after a failed lookup.** Matches the previous hook, but a bad cookie breaks public pages and reports the Convex auth error to Sentry.
2. **Catch `InvalidAuthHeader` in each public loader and retry without auth.** Works page by page, and misses any later Convex call that still reads the failed token from AsyncLocalStorage.
3. **Resolve the user first, then forward the token only when `locals.user` is set.** Failed cookies stay on the browser for a later successful lookup, while the current request continues as anonymous. Public pages load; protected pages still redirect per ADR-0002.

## Decision

Option 3. After `getCurrentUser` returns null or throws, `hooks.server.ts` clears `locals.token` and runs `resolve()` without that JWT in AsyncLocalStorage.

## Consequences

- `/all-spots` and `/p/*` stay available when the request carries an unresolved Convex JWT cookie.
- Protected routes still redirect to `/login` because `locals.user` is null (ADR-0002).
- A transient `getCurrentUser` failure still signs the request out for that load, and public queries run anonymously instead of failing.
- Login and token refresh still depend on Convex HTTP actions (`/api/auth/*`). Dropping the unresolved JWT does not repair a JWKS or Better Auth outage.

## Evidence

- Production probe on 2026-12-31: `/all-spots` is 200 with no cookie and 500 when `better-auth.convex_jwt` is a JWT with no `iss` claim. The same no-`iss` token against Convex `places:getAll` returns `InvalidAuthHeader` / missing `iss`.
- Unit tests in `src/lib/utils/convex-request-token.test.ts`.
