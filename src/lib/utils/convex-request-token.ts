/**
 * Keep a Convex JWT on the rest of the request only after `getCurrentUser`
 * resolved a user. An unresolved cookie must not be forwarded: Convex rejects
 * the Authorization header, and public queries such as `places:getAll` then
 * fail even though they do not require auth.
 */
export function forwardedConvexToken(
  cookieToken: string | undefined,
  user: { id: string } | null,
): string | undefined {
  if (!cookieToken || user == null) return undefined;
  return cookieToken;
}
