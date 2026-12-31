import { sequence } from "@sveltejs/kit/hooks";
import { dev } from "$app/environment";
import { initCloudflareSentryHandle, sentryHandle, handleErrorWithSentry } from "@sentry/sveltekit";
import type { Cookies, Handle, RequestEvent } from "@sveltejs/kit";
import { JWT_COOKIE_NAME } from "@convex-dev/better-auth/plugins";
import {
  createConvexHttpClient,
  createSvelteKitHandler,
  getToken,
} from "@mmailaender/convex-better-auth-svelte/sveltekit";
import { getSessionCookie } from "better-auth/cookies";
import { withServerConvexToken } from "convex-svelte/sveltekit/server";
import { api } from "$convex/_generated/api";
import { shouldDropLocalSentryEvent } from "$lib/adapters/secondary/sentry/event-filter";

type SentryInitOptions = NonNullable<Parameters<typeof initCloudflareSentryHandle>[0]>;
type SentryBeforeSendEvent = Parameters<NonNullable<SentryInitOptions["beforeSend"]>>[0];

const sentryOptions: SentryInitOptions = {
  dsn: "https://7ab0ec7634448d8b30f20c5bcffb7121@o4510803666927616.ingest.us.sentry.io/4510803670663168",
  enabled: !dev,
  environment: dev ? "development" : "production",
  tracesSampleRate: 1.0,
  enableLogs: true,
  beforeSend(event: SentryBeforeSendEvent) {
    return shouldDropLocalSentryEvent(event) ? null : event;
  },
};

const CONVEX_JWT_COOKIE_BASE_NAME = `better-auth.${JWT_COOKIE_NAME}`;
const CONVEX_JWT_COOKIE_MAX_AGE_SECONDS = 60 * 15;
const JWT_EXPIRATION_TOLERANCE_SECONDS = 5;

const FORWARDED_AUTH_HEADER_NAMES = new Set([
  "accept",
  "authorization",
  "better-auth-cookie",
  "cookie",
  "origin",
  "referer",
  "user-agent",
]);

type RawAuthUser = {
  id?: string;
  _id?: string;
  email?: string | null;
  name?: string | null;
};

type ResolvedSession = {
  token: string | undefined;
  user: App.Locals["user"];
};

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const json = atob(padded);
    const parsed = JSON.parse(json) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function isJwtUsable(token: string | undefined, nowMs = Date.now()): token is string {
  if (!token) return false;
  const claims = decodeJwtPayload(token);
  if (!claims || typeof claims.exp !== "number") return false;
  const nowSeconds = Math.floor(nowMs / 1000);
  return claims.exp > nowSeconds + JWT_EXPIRATION_TOLERANCE_SECONDS;
}

export function isHttpsRequest(url: URL, headers: Headers): boolean {
  const forwardedProto =
    headers.get("x-better-auth-forwarded-proto") ?? headers.get("x-forwarded-proto");
  if (forwardedProto) {
    const primary = forwardedProto.split(",")[0]?.trim().toLowerCase();
    if (primary === "https") return true;
    if (primary === "http") return false;
  }
  return url.protocol === "https:";
}

export function setConvexJwtCookie(cookies: Cookies, token: string, secure: boolean): void {
  const name = secure ? `__Secure-${CONVEX_JWT_COOKIE_BASE_NAME}` : CONVEX_JWT_COOKIE_BASE_NAME;
  cookies.set(name, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure,
    maxAge: CONVEX_JWT_COOKIE_MAX_AGE_SECONDS,
  });
}

export async function fetchConvexJwtFromSession(
  request: Request,
  requestUrl: URL,
  opts?: {
    convexSiteUrl?: string;
    fetchFn?: typeof fetch;
  },
): Promise<string | undefined> {
  if (opts?.convexSiteUrl === "") return undefined;

  try {
    const tokenRequestUrl = new URL("/api/auth/convex/token", requestUrl.origin);
    const headers = new Headers();
    for (const [headerName, headerValue] of request.headers.entries()) {
      if (FORWARDED_AUTH_HEADER_NAMES.has(headerName.toLowerCase())) {
        headers.set(headerName, headerValue);
      }
    }

    let response: Response;
    if (opts?.fetchFn && opts?.convexSiteUrl) {
      const targetUrl = new URL("/api/auth/convex/token", opts.convexSiteUrl);
      headers.set("host", targetUrl.host);
      headers.set("x-forwarded-host", requestUrl.host);
      headers.set("x-forwarded-proto", requestUrl.protocol.replace(/:$/, ""));
      headers.set("x-better-auth-forwarded-host", requestUrl.host);
      headers.set("x-better-auth-forwarded-proto", requestUrl.protocol.replace(/:$/, ""));
      headers.set("accept-encoding", "identity");

      response = await opts.fetchFn(targetUrl.toString(), {
        method: "GET",
        headers,
        redirect: "manual",
      });
    } else {
      const authHandler = createSvelteKitHandler(
        opts?.convexSiteUrl ? { convexSiteUrl: opts.convexSiteUrl } : undefined,
      );
      const tokenRequest = new Request(tokenRequestUrl.toString(), {
        method: "GET",
        headers,
      });
      response = await authHandler.GET({
        request: tokenRequest,
      } as RequestEvent);
    }

    if (!response.ok) return undefined;

    const payload = (await response.json()) as { token?: unknown } | null;
    return typeof payload?.token === "string" && payload.token.length > 0
      ? payload.token
      : undefined;
  } catch (error) {
    console.error("[bs] HOOKS::SERVER::fetchConvexJwt", error);
    return undefined;
  }
}

async function queryCurrentUser(
  token: string,
  createClient: typeof createConvexHttpClient = createConvexHttpClient,
): Promise<App.Locals["user"]> {
  const client = createClient({ token });
  const raw = (await client.query(api.auth.getCurrentUser, {})) as RawAuthUser | null;
  const resolvedId = raw?.id ?? raw?._id;
  if (!raw || !resolvedId) return null;
  return {
    id: String(resolvedId),
    email: raw.email ?? null,
    name: raw.name ?? null,
  };
}

export async function resolveServerSession(
  event: Pick<RequestEvent, "cookies" | "request" | "url">,
  deps?: {
    convexSiteUrl?: string;
    fetchFn?: typeof fetch;
    createClient?: typeof createConvexHttpClient;
    nowMs?: number;
  },
): Promise<ResolvedSession> {
  if (event.url.pathname.startsWith("/api/auth")) {
    return { token: getToken(event.cookies), user: null };
  }

  const cookieToken = getToken(event.cookies);
  const hasUsableCookieToken = isJwtUsable(cookieToken, deps?.nowMs);
  const hasSessionCookie = Boolean(getSessionCookie(event.request.headers));

  let activeToken: string | undefined = hasUsableCookieToken ? cookieToken : undefined;
  let tokenIsFresh = false;

  const refreshFromSession = async (): Promise<string | undefined> => {
    if (!hasSessionCookie) return undefined;
    const refreshed = await fetchConvexJwtFromSession(event.request, event.url, {
      convexSiteUrl: deps?.convexSiteUrl,
      fetchFn: deps?.fetchFn,
    });
    if (refreshed) {
      setConvexJwtCookie(
        event.cookies,
        refreshed,
        isHttpsRequest(event.url, event.request.headers),
      );
      tokenIsFresh = true;
    }
    return refreshed;
  };

  if (!activeToken) {
    activeToken = await refreshFromSession();
  }

  if (!activeToken) {
    return { token: undefined, user: null };
  }

  try {
    const user = await queryCurrentUser(activeToken, deps?.createClient);
    if (user) {
      return { token: activeToken, user };
    }
  } catch (error) {
    console.error("[bs] HOOKS::SERVER::auth", error);
  }

  if (!tokenIsFresh && hasSessionCookie) {
    const refreshed = await refreshFromSession();
    if (refreshed) {
      try {
        const user = await queryCurrentUser(refreshed, deps?.createClient);
        if (user) {
          return { token: refreshed, user };
        }
      } catch (error) {
        console.error("[bs] HOOKS::SERVER::auth", error);
      }
    }
  }

  return { token: undefined, user: null };
}

export const handle: Handle = sequence(
  initCloudflareSentryHandle(sentryOptions),
  sentryHandle(),
  async ({ event, resolve }) => {
    const { token, user } = await resolveServerSession(event);
    event.locals.token = token;
    event.locals.user = user;

    return withServerConvexToken(token, () => resolve(event));
  },
);

export const handleError = handleErrorWithSentry();
