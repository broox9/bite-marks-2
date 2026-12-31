import { describe, expect, it, vi } from "vite-plus/test";
import { mapAuthUser, resolveServerAuth } from "./server-auth";

describe("mapAuthUser", () => {
  it("prefers id and falls back to _id", () => {
    expect(mapAuthUser({ id: "user_1", email: "a@example.invalid", name: "Ada" })).toEqual({
      id: "user_1",
      email: "a@example.invalid",
      name: "Ada",
    });
    expect(mapAuthUser({ _id: "user_2" })).toEqual({
      id: "user_2",
      email: null,
      name: null,
    });
  });

  it("returns null for a missing user record", () => {
    expect(mapAuthUser(null)).toBeNull();
    expect(mapAuthUser(undefined)).toBeNull();
  });
});

describe("resolveServerAuth", () => {
  it("skips Convex when the request has no JWT cookie", async () => {
    const fetchCurrentUser = vi.fn();
    await expect(resolveServerAuth({ token: undefined, fetchCurrentUser })).resolves.toEqual({
      user: null,
      token: undefined,
    });
    expect(fetchCurrentUser).not.toHaveBeenCalled();
  });

  it("keeps the token when Convex accepts it and returns a user", async () => {
    const fetchCurrentUser = vi.fn().mockResolvedValue({
      id: "user_1",
      email: "a@example.invalid",
      name: "Ada",
    });

    await expect(resolveServerAuth({ token: "convex-jwt", fetchCurrentUser })).resolves.toEqual({
      user: { id: "user_1", email: "a@example.invalid", name: "Ada" },
      token: "convex-jwt",
    });
  });

  it("keeps an accepted token when Convex returns no user record", async () => {
    const fetchCurrentUser = vi.fn().mockResolvedValue(null);

    await expect(resolveServerAuth({ token: "convex-jwt", fetchCurrentUser })).resolves.toEqual({
      user: null,
      token: "convex-jwt",
    });
  });

  it("drops a token that Convex rejects so later public queries stay anonymous", async () => {
    const rejection = new Error(
      '{"code":"InvalidAuthHeader","message":"Missing issuer claim (\'iss\') in JWT payload."}',
    );
    const fetchCurrentUser = vi.fn().mockRejectedValue(rejection);
    const onError = vi.fn();

    await expect(
      resolveServerAuth({
        token: "jwt-without-iss",
        fetchCurrentUser,
        onError,
      }),
    ).resolves.toEqual({
      user: null,
      token: undefined,
    });
    expect(onError).toHaveBeenCalledWith(rejection);
  });
});
