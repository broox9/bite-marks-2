import { describe, expect, it } from "vite-plus/test";
import { usableConvexAuthToken } from "./convex-auth-token";

const ISSUER = "https://example.convex.site";

function encodeSegment(value: unknown): string {
  return btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function makeJwt(payload: Record<string, unknown>): string {
  return `${encodeSegment({ alg: "RS256", typ: "JWT" })}.${encodeSegment(payload)}.sig`;
}

describe("usableConvexAuthToken", () => {
  it("keeps a JWT whose issuer and audience match this Convex site", () => {
    const token = makeJwt({
      sub: "user_1",
      iss: ISSUER,
      aud: "convex",
    });
    expect(usableConvexAuthToken(token, ISSUER)).toBe(token);
  });

  it("keeps a JWT whose audience is a list that includes convex", () => {
    const token = makeJwt({
      sub: "user_1",
      iss: `${ISSUER}/`,
      aud: ["convex"],
    });
    expect(usableConvexAuthToken(token, ISSUER)).toBe(token);
  });

  it("drops a JWT that is missing the issuer claim", () => {
    const token = makeJwt({
      sub: "user_1",
      aud: "convex",
    });
    expect(usableConvexAuthToken(token, ISSUER)).toBeUndefined();
  });

  it("drops a JWT whose issuer is null or belongs to another site", () => {
    expect(usableConvexAuthToken(makeJwt({ iss: null, aud: "convex" }), ISSUER)).toBeUndefined();
    expect(
      usableConvexAuthToken(makeJwt({ iss: "https://other.convex.site", aud: "convex" }), ISSUER),
    ).toBeUndefined();
  });

  it("drops a JWT whose audience is not convex", () => {
    const token = makeJwt({
      iss: ISSUER,
      aud: "someone-else",
    });
    expect(usableConvexAuthToken(token, ISSUER)).toBeUndefined();
  });

  it("drops values that are not JWTs", () => {
    expect(usableConvexAuthToken(undefined, ISSUER)).toBeUndefined();
    expect(usableConvexAuthToken("", ISSUER)).toBeUndefined();
    expect(usableConvexAuthToken("not-a-jwt", ISSUER)).toBeUndefined();
    expect(usableConvexAuthToken("aaa.bbb", ISSUER)).toBeUndefined();
  });
});
