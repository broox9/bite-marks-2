---
id: ADR-0003
title: Drop a Convex JWT that user lookup rejected before later queries
status: proposed
date: 2026-12-31
deciders: [Brookes]
related: [BITE-MARKS-2-2J, ADR-0002]
supersedes:
superseded_by:
---

# ADR-0003: Drop a Convex JWT that user lookup rejected before later queries

## Context

`src/hooks.server.ts` reads the Better Auth Convex JWT cookie and calls `auth.getCurrentUser`. ADR-0002 already treats a failed or empty lookup as `locals.user === null` and keeps the cookie so a transient Convex error does not sign the browser out.

The request still wrapped `resolve()` in `withServerConvexToken(cookieToken)`. `createConvexHttpClient()` then attached that same JWT to every later SSR query. Convex rejects a request whose `Authorization` header is present but invalid, including a public query such as `places:getAll`. `/all-spots` and `/p/[placeId]` therefore returned HTTP 500 whenever the cookie JWT was refused.

Sentry `BITE-MARKS-2-2J` is that refusal. Live probes on 2026-12-31 reproduced two `InvalidAuthHeader` bodies:

- a JWT with no `iss` claim, matching the current issue title
- a JWT whose `iss` is the production Convex site, which fails because `https://agreeable-grouse-769.convex.site/api/auth/convex/jwks` returns HTTP 500

Unauthenticated catalog queries still succeed. Production Convex HTTP actions, including JWKS and `/api/auth/ok`, still return 500. This ADR does not restore sign-in. It stops a refused token from taking down public pages and from turning those refusals into uncaught SSR errors.

## Options considered

1. **Keep forwarding the cookie JWT after a failed lookup.** Matches the previous hooks implementation. Public pages crash for any visitor who still holds a refused `better-auth.convex_jwt` cookie, including during the production JWKS outage.
2. **Delete the cookie whenever `getCurrentUser` throws.** Clears the bad credential, but ADR-0002 already rejected cookie deletion on lookup failure because a transient Convex error would sign the user out.
3. **Keep the cookie, set `locals.user` to null, and omit the refused token from later Convex calls in that request.** Public catalog queries run anonymously. Protected routes still redirect through ADR-0002. A later request can retry the cookie after Convex recovers.

## Decision

Option 3. After `getCurrentUser` throws, `hooks.server.ts` resolves the rest of the request with no server Convex token. The cookie stays in the browser. A lookup that returns `null` without throwing still forwards the token, because Convex accepted the JWT.

## Consequences

- `/all-spots` and `/p/[placeId]` render for a visitor whose JWT cookie Convex refuses, instead of returning HTTP 500.
- Protected routes still require `locals.user != null` and redirect to `/login`.
- Sign-in, session refresh, and JWKS stay unavailable while production Convex HTTP actions return 500. That remains an operational follow-up on `agreeable-grouse-769`.
- `src/hooks.server.ts` is an architecture path, so this change is recorded here.

## Evidence

- Sentry issue `BITE-MARKS-2-2J` (`https://solobroox.sentry.io/issues/7913828415/`).
- 2026-12-31 probes: `/all-spots` is 200 with no cookie and 500 with a synthetic JWT cookie; `places:getAll` with that JWT returns `InvalidAuthHeader`; the same query with no `Authorization` header returns the catalog.
- Unit tests in `src/lib/utils/server-auth.test.ts`.
