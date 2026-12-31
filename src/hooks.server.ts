import { sequence } from "@sveltejs/kit/hooks";
import { dev } from "$app/environment";
import type { ErrorEvent as SentryErrorEvent } from "@sentry/core";
import { initCloudflareSentryHandle, sentryHandle, handleErrorWithSentry } from "@sentry/sveltekit";
import type { Handle } from "@sveltejs/kit";
import { createConvexHttpClient, getToken } from "@mmailaender/convex-better-auth-svelte/sveltekit";
import { withServerConvexToken } from "convex-svelte/sveltekit/server";
import { api } from "$convex/_generated/api";
import { shouldDropLocalSentryEvent } from "$lib/adapters/secondary/sentry/event-filter";
import { resolveServerAuth } from "$lib/utils/server-auth";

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

    const resolved = await resolveServerAuth({
      token: cookieToken,
      fetchCurrentUser: () =>
        withServerConvexToken(cookieToken, async () => {
          const client = createConvexHttpClient();
          return client.query(api.auth.getCurrentUser, {});
        }),
      onError: (error) => {
        console.error("[bs] HOOKS::SERVER::auth", error);
      },
    });

    event.locals.token = resolved.token;
    event.locals.user = resolved.user;

    // ADR-0003: a JWT that Convex refused must not ride along on later
    // queries. Public catalog pages stay readable; protected routes still
    // gate on locals.user (ADR-0002).
    return withServerConvexToken(resolved.token, async () => {
      return resolve(event);
    });
  },
);

export const handleError = handleErrorWithSentry();
