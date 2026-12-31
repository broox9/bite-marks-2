---
id: ADR-0004
title: Forward only Convex JWTs issued for this deployment
status: proposed
date: 2026-12-31
deciders: [Brookes]
related: [ADR-0002, BITE-MARKS-2-2K]
supersedes:
superseded_by:
---

# ADR-0004: Forward only Convex JWTs issued for this deployment

## Context

`src/hooks.server.ts` reads the Better Auth Convex JWT cookie and stores it on the request. `createConvexHttpClient()` then attaches that value to every Convex call, including public catalog queries such as `places:getAll`.

Convex rejects an Authorization header before the query runs when the JWT has no `iss` claim, is not a JWT, or names another issuer. Public routes such as `/all-spots` and `/p/[placeId]` stay reachable without a resolved user (ADR-0002), so that rejection becomes an uncaught 500. Sentry issue `BITE-MARKS-2-2K` is that `InvalidAuthHeader` for a missing `iss` claim.

Better Auth always writes `iss` and `aud=convex` when it signs a Convex JWT. A cookie that lacks those claims is not a session this app issued.

## Options considered

1. **Forward every cookie value and catch Convex auth errors on each query.** Public pages stay up, but every caller has to remember the catch, and a missed call still 500s.
2. **Treat any cookie as signed-in until Convex accepts it.** Leaves public catalog reads coupled to whatever string is in the cookie.
3. **Forward the cookie only when the unsigned payload names this Convex site as issuer and `convex` as audience.** Unusable cookies never become Authorization headers. Convex still verifies signature, expiry, and JWKS.

## Decision

Option 3. `hooks.server.ts` keeps a cookie JWT only when `usableConvexAuthToken` finds this deployment's issuer and the Convex audience. Otherwise the request continues unauthenticated, which ADR-0002 already handles.

## Consequences

- Public catalog pages load even when a visitor presents a JWT with no `iss` claim.
- Protected routes still redirect when `locals.user` is null.
- A well-formed JWT for this issuer that Convex later rejects (expired signature, JWKS outage) can still fail authenticated queries. Public pages remain exposed to that narrower case until those reads stop sending auth.
- Parallel PRs for `BITE-MARKS-2-2J` drop a token after `getCurrentUser` fails. Those cover the JWKS-outage case on public pages. This ADR covers the earlier filter: do not send a cookie that cannot be a Convex JWT for this site. Review one public-page fix; do not merge overlapping hook changes together.

## Evidence

- Live `GET /all-spots` and `GET /p/[placeId]` return 200 with no cookie and 500 when the Convex JWT cookie is a JWT without `iss`.
- The same dummy JWT against production `places:getAll` returns the Sentry body: `Missing issuer claim ('iss') in JWT payload`.
- Unit tests in `src/lib/utils/convex-auth-token.test.ts`.
