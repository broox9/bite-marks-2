// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flushSync, mount, unmount } from "svelte";

import ListPage from "./+page.svelte";

vi.mock("$app/navigation", () => ({
  invalidateAll: vi.fn(),
}));

vi.mock("$lib/adapters/primary/remote-handlers/spots.remote", () => ({
  getSpots: () => ({
    current: { rows: [] },
    error: null,
    loading: false,
  }),
  deleteUserSpot: vi.fn(),
}));

describe("saved spots map", () => {
  let component: ReturnType<typeof mount> | undefined;
  let target: HTMLDivElement;

  afterEach(async () => {
    if (component) {
      await unmount(component);
      component = undefined;
    }
    target.remove();
  });

  it("keeps the list usable when the browser cannot start WebGL", () => {
    target = document.createElement("div");
    document.body.append(target);
    component = mount(ListPage, { target });
    flushSync();

    expect(target.textContent).toContain("This browser cannot display the map");
    expect(target.textContent).toContain("No saved spots yet");
    expect(target.querySelector("[aria-label='Zoom in']")).toBeNull();
  });
});
