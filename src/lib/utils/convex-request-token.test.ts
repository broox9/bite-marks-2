import { describe, expect, it } from "vite-plus/test";
import { forwardedConvexToken } from "./convex-request-token";

describe("forwardedConvexToken", () => {
  it("forwards the cookie token only after a user is resolved", () => {
    expect(forwardedConvexToken("jwt-token", { id: "user_1" })).toBe("jwt-token");
  });

  it("drops a cookie token when getCurrentUser did not resolve a user", () => {
    expect(forwardedConvexToken("jwt-without-iss", null)).toBeUndefined();
    expect(forwardedConvexToken("not-a-jwt", null)).toBeUndefined();
  });

  it("stays empty when the request has no cookie token", () => {
    expect(forwardedConvexToken(undefined, null)).toBeUndefined();
    expect(forwardedConvexToken(undefined, { id: "user_1" })).toBeUndefined();
  });
});
