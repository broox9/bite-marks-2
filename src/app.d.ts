// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
  namespace App {
    // interface Error {}
    interface Locals {
      /**
       * Convex JWT forwarded on this request (set in hooks.server.ts).
       * Undefined when the cookie is missing or Convex rejected the token.
       */
      token: string | undefined;
      /**
       * Current Better Auth user when authenticated (set in +layout.server.ts).
       * Shape matches authComponent.getAuthUser / Better Auth user.
       */
      user: { id: string; email?: string | null; name?: string | null } | null;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};
