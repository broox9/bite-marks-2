import { describe, expect, it, vi } from "vite-plus/test";

import { createMapboxMap, MAPBOX_WEBGL_INIT_ERROR } from "./create-map";

const options = { container: {} as HTMLElement };

describe("createMapboxMap", () => {
  it("skips construction when Mapbox reports it is unsupported", () => {
    const supported = vi.fn(() => false);
    const Map = vi.fn();
    expect(createMapboxMap({ supported, Map }, options)).toBeNull();
    expect(supported).toHaveBeenCalledWith(false);
    expect(Map).not.toHaveBeenCalled();
  });

  it("returns null when map construction throws the WebGL init error", () => {
    const replaceChildren = vi.fn();
    const container = { replaceChildren } as unknown as HTMLElement;
    class Map {
      constructor() {
        throw new Error(MAPBOX_WEBGL_INIT_ERROR);
      }
    }

    expect(createMapboxMap({ supported: () => true, Map }, { container })).toBeNull();
    expect(replaceChildren).toHaveBeenCalledOnce();
  });

  it("returns null when the support probe throws the WebGL init error", () => {
    class Map {
      constructor() {
        throw new Error("should not construct");
      }
    }
    const map = createMapboxMap(
      {
        supported: () => {
          throw new Error(MAPBOX_WEBGL_INIT_ERROR);
        },
        Map,
      },
      options,
    );

    expect(map).toBeNull();
  });

  it("rethrows unrelated construction failures", () => {
    class Map {
      constructor() {
        throw new Error("Missing container");
      }
    }

    expect(() => createMapboxMap({ supported: () => true, Map }, options)).toThrow(
      "Missing container",
    );
  });

  it("returns the constructed map when WebGL is available", () => {
    const constructed: unknown[] = [];
    class Map {
      constructor(options: unknown) {
        constructed.push(options);
      }
    }
    const supported = vi.fn(() => true);

    const map = createMapboxMap({ supported, Map }, options);
    expect(map).toBeInstanceOf(Map);
    expect(supported).toHaveBeenCalledWith(false);
    expect(constructed).toEqual([options]);
  });
});
