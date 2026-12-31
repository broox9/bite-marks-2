export type ServerAuthUser = {
  id: string;
  email: string | null;
  name: string | null;
};

export type ResolvedServerAuth = {
  user: ServerAuthUser | null;
  /**
   * JWT to attach to later Convex calls in this request.
   * Dropped when Convex rejects the cookie token, so public queries are not
   * poisoned by an `InvalidAuthHeader` on an otherwise anonymous catalog read.
   */
  token: string | undefined;
};

type AuthUserRecord = {
  id?: string;
  _id?: string;
  email?: string | null;
  name?: string | null;
};

export function mapAuthUser(raw: unknown): ServerAuthUser | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as AuthUserRecord;
  return {
    id: String(record.id ?? record._id),
    email: record.email ?? null,
    name: record.name ?? null,
  };
}

/**
 * Resolve the request user from the Convex JWT cookie.
 *
 * `getCurrentUser` throwing means Convex refused the Authorization header
 * (`InvalidAuthHeader`, JWKS fetch failure, malformed JWT). Keep the cookie
 * for a later retry, but do not forward that token on subsequent queries.
 */
export async function resolveServerAuth(input: {
  token: string | undefined;
  fetchCurrentUser: () => Promise<unknown>;
  onError?: (error: unknown) => void;
}): Promise<ResolvedServerAuth> {
  if (!input.token) {
    return { user: null, token: undefined };
  }

  try {
    const raw = await input.fetchCurrentUser();
    return { user: mapAuthUser(raw), token: input.token };
  } catch (error) {
    input.onError?.(error);
    return { user: null, token: undefined };
  }
}
