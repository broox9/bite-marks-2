import { sequence } from "@sveltejs/kit/hooks";
import { dev } from "$app/environment";
import type { ErrorEvent as SentryErrorEvent } from "@sentry/core";
import { initCloudflareSentryHandle, sentryHandle, handleErrorWithSentry } from "@sentry/sveltekit";
import type { Handle } from "@sveltejs/kit";
import { createConvexHttpClient, getToken } from "@mmailaender/convex-better-auth-svelte/sveltekit";
import { withServerConvexToken } from "convex-svelte/sveltekit/server";
import { api } from "$convex/_generated/api";
import { shouldDropLocalSentryEvent } from "$lib/adapters/secondary/sentry/event-filter";
import { forwardedConvexToken } from "$lib/utils/convex-request-token";

const sentryOptions = {
  dsn: "https://7ab0ec7634448d8b30f20c5bcffb7121@o4510803666927616.ingest.us.sentry.io/4510803670663168",
  enabled: !dev,
  environment: dev ? "development" : "production",
  tracesSampleRate: 1.0,
  enableLogs: true,
  beforeSend(event: SentryErrorEvent) {
    return shouldDropLocalSentryEvent(event) ? null : event;
  },
};

export const handle: Handle = sequence(
  initCloudflareSentryHandle(sentryOptions),
  sentryHandle(),
  async ({ event, resolve }) => {
    const cookieToken = getToken(event.cookies);

    const user = await withServerConvexToken(cookieToken, async () => {
      if (!cookieToken) return null;
      try {
        const client = createConvexHttpClient();
        const raw = (await client.query(api.auth.getCurrentUser, {})) as {
          id?: string;
          _id?: string;
          email?: string | null;
          name?: string | null;
        } | null;
        return raw
          ? {
              id: String(raw.id ?? raw._id),
              email: raw.email ?? null,
              name: raw.name ?? null,
            }
          : null;
      } catch (error) {
        console.error("[bs] HOOKS::SERVER::auth", error);
        return null;
      }
    });

    // ADR-0003: public Convex queries must not inherit a JWT that failed user
    // resolution. Convex rejects that Authorization header even on queries
    // that allow anonymous access.
    const token = forwardedConvexToken(cookieToken, user);
    event.locals.token = token;
    event.locals.user = user;

    return withServerConvexToken(token, () => resolve(event));
  },
);

export const handleError = handleErrorWithSentry();
