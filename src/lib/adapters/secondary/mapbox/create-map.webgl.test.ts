// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import mapboxgl from "mapbox-gl";

import { createMapboxMap, MAPBOX_WEBGL_INIT_ERROR } from "./create-map";

describe("createMapboxMap with mapbox-gl", () => {
  it("does not throw when this environment cannot create a WebGL2 context", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    expect(
      () =>
        new mapboxgl.Map({
          container,
          center: [0, 0],
          zoom: 1,
        }),
    ).toThrow(MAPBOX_WEBGL_INIT_ERROR);

    const guarded = document.createElement("div");
    document.body.appendChild(guarded);
    expect(
      createMapboxMap(
        { supported: () => true, Map: mapboxgl.Map },
        {
          container: guarded,
          center: [0, 0],
          zoom: 1,
        },
      ),
    ).toBeNull();
    expect(guarded.childElementCount).toBe(0);
  });
});
