/**
 * Keep a cookie JWT only when Convex can treat it as a token from this
 * deployment. Convex rejects any other Authorization value with
 * InvalidAuthHeader before a query runs, including public catalog reads.
 *
 * Signature, expiry, and JWKS checks stay with Convex. This only inspects
 * the unsigned payload so the Worker never forwards a token that cannot
 * match the configured auth provider.
 */

function decodeBase64Url(segment: string): string | null {
  try {
    const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (padded.length % 4)) % 4;
    return atob(padded + "=".repeat(padLength));
  } catch {
    return null;
  }
}

function readJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    return null;
  }

  const json = decodeBase64Url(parts[1]);
  if (json == null) return null;

  try {
    const payload = JSON.parse(json) as unknown;
    if (payload == null || typeof payload !== "object" || Array.isArray(payload)) {
      return null;
    }
    return payload as Record<string, unknown>;
  } catch {
    return null;
  }
}

function issuerMatches(iss: unknown, expectedIssuer: string): boolean {
  if (typeof iss !== "string" || iss.length === 0) return false;
  return iss.replace(/\/$/, "") === expectedIssuer.replace(/\/$/, "");
}

function audienceMatchesConvex(aud: unknown): boolean {
  if (aud === "convex") return true;
  return Array.isArray(aud) && aud.includes("convex");
}

export function usableConvexAuthToken(
  token: string | undefined,
  expectedIssuer: string,
): string | undefined {
  if (!token || !expectedIssuer) return undefined;

  const payload = readJwtPayload(token);
  if (!payload) return undefined;
  if (!issuerMatches(payload.iss, expectedIssuer)) return undefined;
  if (!audienceMatchesConvex(payload.aud)) return undefined;
  return token;
}
