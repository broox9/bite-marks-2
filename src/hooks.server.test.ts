import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Cookies } from "@sveltejs/kit";

vi.mock("$app/environment", () => ({
  dev: true,
  browser: false,
  building: false,
  version: "test",
}));

vi.mock("$env/static/public", () => ({
  PUBLIC_CONVEX_SITE_URL: "https://agreeable-grouse-769.convex.site",
  PUBLIC_CONVEX_URL: "https://agreeable-grouse-769.convex.cloud",
}));

import {
  fetchConvexJwtFromSession,
  isHttpsRequest,
  isJwtUsable,
  resolveServerSession,
  setConvexJwtCookie,
} from "./hooks.server";

function encodeBase64Url(input: string): string {
  return Buffer.from(input, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = encodeBase64Url(JSON.stringify({ alg: "EdDSA", typ: "JWT" }));
  const body = encodeBase64Url(JSON.stringify(payload));
  return `${header}.${body}.signature`;
}

function createMockCookies(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const setCalls: Array<{
    name: string;
    value: string;
    opts: Parameters<Cookies["set"]>[2];
  }> = [];

  const cookies: Cookies = {
    get: (name: string) => store.get(name),
    getAll: () => Array.from(store.entries()).map(([name, value]) => ({ name, value })),
    set: (name, value, opts) => {
      store.set(name, value);
      setCalls.push({ name, value, opts });
    },
    delete: (name) => {
      store.delete(name);
    },
    serialize: (name, value) => `${name}=${value}`,
  };

  return { cookies, store, setCalls };
}

function createEvent(options: {
  url?: string;
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
}) {
  const url = new URL(options.url ?? "https://bite.broox.us/list");
  const cookieEntries = Object.entries(options.cookies ?? {});
  const cookieHeader = cookieEntries.map(([name, value]) => `${name}=${value}`).join("; ");

  const headers = new Headers(options.headers);
  if (cookieHeader && !headers.has("cookie")) {
    headers.set("cookie", cookieHeader);
  }

  const { cookies, store, setCalls } = createMockCookies(options.cookies);
  const request = new Request(url.toString(), { headers });

  return {
    event: { cookies, request, url },
    store,
    setCalls,
  };
}

describe("hooks.server session and JWT resolution", () => {
  const nowMs = 1_700_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  const validJwt = makeFakeJwt({ sub: "user-123", exp: nowSec + 900 });
  const refreshedJwt = makeFakeJwt({ sub: "user-123", exp: nowSec + 900, jti: "fresh" });
  const expiredJwt = makeFakeJwt({ sub: "user-123", exp: nowSec - 10 });

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("isJwtUsable", () => {
    it("accepts a well-formed, non-expired JWT", () => {
      expect(isJwtUsable(validJwt, nowMs)).toBe(true);
    });

    it("rejects missing, malformed, or expired JWTs", () => {
      expect(isJwtUsable(undefined, nowMs)).toBe(false);
      expect(isJwtUsable("", nowMs)).toBe(false);
      expect(isJwtUsable("not-a-jwt", nowMs)).toBe(false);
      expect(isJwtUsable(expiredJwt, nowMs)).toBe(false);
      expect(isJwtUsable(makeFakeJwt({ sub: "user-123" }), nowMs)).toBe(false);
    });
  });

  describe("isHttpsRequest & setConvexJwtCookie", () => {
    it("uses __Secure-better-auth.convex_jwt on HTTPS and better-auth.convex_jwt on HTTP", () => {
      expect(isHttpsRequest(new URL("https://bite.broox.us/list"), new Headers())).toBe(true);
      expect(isHttpsRequest(new URL("http://localhost:5173/list"), new Headers())).toBe(false);
      expect(
        isHttpsRequest(
          new URL("http://localhost:5173/list"),
          new Headers({ "x-forwarded-proto": "https" }),
        ),
      ).toBe(true);

      const httpsCookies = createMockCookies();
      setConvexJwtCookie(httpsCookies.cookies, validJwt, true);
      expect(httpsCookies.setCalls).toEqual([
        {
          name: "__Secure-better-auth.convex_jwt",
          value: validJwt,
          opts: {
            path: "/",
            httpOnly: true,
            sameSite: "lax",
            secure: true,
            maxAge: 900,
          },
        },
      ]);

      const httpCookies = createMockCookies();
      setConvexJwtCookie(httpCookies.cookies, validJwt, false);
      expect(httpCookies.setCalls).toEqual([
        {
          name: "better-auth.convex_jwt",
          value: validJwt,
          opts: {
            path: "/",
            httpOnly: true,
            sameSite: "lax",
            secure: false,
            maxAge: 900,
          },
        },
      ]);
    });
  });

  describe("resolveServerSession", () => {
    it("fetches a Convex JWT and resolves the user when a Better Auth session cookie is present without a JWT cookie (post-sign-in redirect)", async () => {
      const { event, setCalls } = createEvent({
        url: "https://bite.broox.us/list",
        cookies: {
          "__Secure-better-auth.session_token": "signed-session-token",
        },
      });

      const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        expect(requestUrl).toBe("https://agreeable-grouse-769.convex.site/api/auth/convex/token");
        const headers = new Headers(init?.headers);
        expect(headers.get("cookie")).toContain(
          "__Secure-better-auth.session_token=signed-session-token",
        );
        expect(headers.get("host")).toBe("agreeable-grouse-769.convex.site");
        expect(headers.get("x-better-auth-forwarded-host")).toBe("bite.broox.us");
        expect(headers.get("x-better-auth-forwarded-proto")).toBe("https");
        return new Response(JSON.stringify({ token: refreshedJwt }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

      const query = vi.fn(async () => {
        return {
          _id: "user-123",
          email: "brookes@example.com",
          name: "Brookes",
        };
      });
      const createClient = vi.fn(({ token }: { token?: string } = {}) => {
        expect(token).toBe(refreshedJwt);
        return { query } as never;
      });

      const resolved = await resolveServerSession(event, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(fetchFn).toHaveBeenCalledOnce();
      expect(createClient).toHaveBeenCalledOnce();
      expect(resolved).toEqual({
        token: refreshedJwt,
        user: {
          id: "user-123",
          email: "brookes@example.com",
          name: "Brookes",
        },
      });
      expect(setCalls).toEqual([
        {
          name: "__Secure-better-auth.convex_jwt",
          value: refreshedJwt,
          opts: {
            path: "/",
            httpOnly: true,
            sameSite: "lax",
            secure: true,
            maxAge: 900,
          },
        },
      ]);
    });

    it("sets an non-__Secure JWT cookie on plain HTTP local dev when refreshing from a session cookie", async () => {
      const { event, setCalls } = createEvent({
        url: "http://localhost:5173/list",
        cookies: {
          "better-auth.session_token": "local-session-token",
        },
      });

      const fetchFn = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ token: refreshedJwt }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      );
      const createClient = vi.fn(() => ({
        query: vi.fn(async () => ({
          id: "user-local",
          email: "local@example.com",
          name: "Local User",
        })),
      }));

      const resolved = await resolveServerSession(event, {
        convexSiteUrl: "https://fastidious-setter-628.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(resolved.user?.id).toBe("user-local");
      expect(setCalls).toHaveLength(1);
      expect(setCalls[0]?.name).toBe("better-auth.convex_jwt");
      expect(setCalls[0]?.opts.secure).toBe(false);
    });

    it("stays anonymous without fetching a token when no session or JWT cookie exists", async () => {
      const { event, setCalls } = createEvent({
        url: "https://bite.broox.us/all-spots",
      });

      const fetchFn = vi.fn<typeof fetch>();
      const createClient = vi.fn();

      const resolved = await resolveServerSession(event, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(resolved).toEqual({ token: undefined, user: null });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(createClient).not.toHaveBeenCalled();
      expect(setCalls).toEqual([]);
    });

    it("degrades to anonymous without throwing when the token endpoint returns an error or network failure", async () => {
      const { event: unauthorizedEvent } = createEvent({
        url: "https://bite.broox.us/list",
        cookies: {
          "__Secure-better-auth.session_token": "expired-session-token",
        },
      });

      const unauthorizedFetch = vi.fn<typeof fetch>(
        async () => new Response("Unauthorized", { status: 401 }),
      );
      const createClient = vi.fn();

      const unauthorizedResult = await resolveServerSession(unauthorizedEvent, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn: unauthorizedFetch,
        createClient: createClient as never,
        nowMs,
      });

      expect(unauthorizedResult).toEqual({ token: undefined, user: null });
      expect(createClient).not.toHaveBeenCalled();

      const { event: networkFailEvent } = createEvent({
        url: "https://bite.broox.us/list",
        cookies: {
          "__Secure-better-auth.session_token": "valid-session-token",
        },
      });
      const throwingFetch = vi.fn<typeof fetch>(async () => {
        throw new Error("socket hang up");
      });

      const networkFailResult = await resolveServerSession(networkFailEvent, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn: throwingFetch,
        createClient: createClient as never,
        nowMs,
      });

      expect(networkFailResult).toEqual({ token: undefined, user: null });
      expect(createClient).not.toHaveBeenCalled();
    });

    it("treats a malformed or expired convex_jwt cookie without a session cookie as signed out without querying Convex", async () => {
      const { event: garbageEvent } = createEvent({
        url: "https://bite.broox.us/settings",
        cookies: {
          "__Secure-better-auth.convex_jwt": "garbage-not-a-jwt",
        },
      });

      const fetchFn = vi.fn<typeof fetch>();
      const createClient = vi.fn();

      const garbageResult = await resolveServerSession(garbageEvent, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(garbageResult).toEqual({ token: undefined, user: null });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(createClient).not.toHaveBeenCalled();
    });

    it("recovers transparently when the 15-minute JWT cookie has expired or is rejected but the session cookie is still valid", async () => {
      const { event: expiredCookieEvent, setCalls } = createEvent({
        url: "https://bite.broox.us/list",
        cookies: {
          "__Secure-better-auth.convex_jwt": expiredJwt,
          "__Secure-better-auth.session_token": "valid-session-token",
        },
      });

      const fetchFn = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ token: refreshedJwt }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      );
      const createClient = vi.fn(({ token }: { token?: string } = {}) => ({
        query: vi.fn(async () =>
          token === refreshedJwt
            ? { id: "user-123", email: "brookes@example.com", name: "Brookes" }
            : null,
        ),
      }));

      const expiredResult = await resolveServerSession(expiredCookieEvent, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(fetchFn).toHaveBeenCalledOnce();
      expect(expiredResult).toEqual({
        token: refreshedJwt,
        user: {
          id: "user-123",
          email: "brookes@example.com",
          name: "Brookes",
        },
      });
      expect(setCalls[0]?.value).toBe(refreshedJwt);

      // Also test when the cookie JWT looks non-expired locally, but Convex rejects it (returns null)
      const { event: staleTokenEvent } = createEvent({
        url: "https://bite.broox.us/list",
        cookies: {
          "__Secure-better-auth.convex_jwt": validJwt,
          "__Secure-better-auth.session_token": "valid-session-token",
        },
      });

      fetchFn.mockClear();
      createClient.mockClear();

      const staleResult = await resolveServerSession(staleTokenEvent, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(fetchFn).toHaveBeenCalledOnce();
      expect(createClient).toHaveBeenCalledTimes(2);
      expect(staleResult).toEqual({
        token: refreshedJwt,
        user: {
          id: "user-123",
          email: "brookes@example.com",
          name: "Brookes",
        },
      });
    });

    it("uses the existing JWT cookie directly without calling /api/auth/convex/token when the JWT is valid", async () => {
      const { event, setCalls } = createEvent({
        url: "https://bite.broox.us/list",
        cookies: {
          "__Secure-better-auth.convex_jwt": validJwt,
          "__Secure-better-auth.session_token": "valid-session-token",
        },
      });

      const fetchFn = vi.fn<typeof fetch>();
      const createClient = vi.fn(({ token }: { token?: string } = {}) => {
        expect(token).toBe(validJwt);
        return {
          query: vi.fn(async () => ({
            id: "user-123",
            email: "brookes@example.com",
            name: "Brookes",
          })),
        };
      });

      const resolved = await resolveServerSession(event, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(fetchFn).not.toHaveBeenCalled();
      expect(setCalls).toEqual([]);
      expect(resolved).toEqual({
        token: validJwt,
        user: {
          id: "user-123",
          email: "brookes@example.com",
          name: "Brookes",
        },
      });
    });

    it("skips token refresh and user resolution on /api/auth/* routes", async () => {
      const { event } = createEvent({
        url: "https://bite.broox.us/api/auth/callback/google",
        cookies: {
          "__Secure-better-auth.session_token": "valid-session-token",
        },
      });

      const fetchFn = vi.fn<typeof fetch>();
      const createClient = vi.fn();

      const resolved = await resolveServerSession(event, {
        convexSiteUrl: "https://agreeable-grouse-769.convex.site",
        fetchFn,
        createClient: createClient as never,
        nowMs,
      });

      expect(fetchFn).not.toHaveBeenCalled();
      expect(createClient).not.toHaveBeenCalled();
      expect(resolved).toEqual({ token: undefined, user: null });
    });
  });

  describe("fetchConvexJwtFromSession", () => {
    it("returns undefined if PUBLIC_CONVEX_SITE_URL is empty or payload has no token", async () => {
      const request = new Request("https://bite.broox.us/list");
      const url = new URL("https://bite.broox.us/list");

      expect(await fetchConvexJwtFromSession(request, url, { convexSiteUrl: "" })).toBeUndefined();

      const emptyJsonFetch = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      );
      expect(
        await fetchConvexJwtFromSession(request, url, {
          convexSiteUrl: "https://agreeable-grouse-769.convex.site",
          fetchFn: emptyJsonFetch,
        }),
      ).toBeUndefined();
    });
  });
});
