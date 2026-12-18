/**
 * Mapbox GL JS 3 throws `Failed to initialize WebGL.` from the Map constructor
 * when `getContext("webgl2")` returns null (`_setupPainter` leaves `painter`
 * undefined). Callers that need a map should treat null as "show a fallback"
 * and keep the rest of the page usable.
 */
export const MAPBOX_WEBGL_INIT_ERROR = "Failed to initialize WebGL.";

export type MapboxMapOptions = {
  container: HTMLElement | string;
  style?: string;
  center?: [number, number];
  zoom?: number;
  interactive?: boolean;
};

type MapboxLike<TMap> = {
  // Mapbox's public `supported` takes a boolean, not an options object.
  // `true` rejects software renderers; pass `false` so only a missing
  // WebGL2 context (and the other hard support checks) skip the map.
  supported?: (failIfMajorPerformanceCaveat?: boolean) => boolean;
  Map: new (options: MapboxMapOptions) => TMap;
};

export function createMapboxMap<TMap>(
  mapbox: MapboxLike<TMap>,
  options: MapboxMapOptions,
): TMap | null {
  try {
    if (typeof mapbox.supported === "function" && mapbox.supported(false) === false) {
      return null;
    }
    return new mapbox.Map(options);
  } catch (error) {
    if (!isMapboxWebGLInitError(error)) throw error;
    clearMapContainer(options.container);
    return null;
  }
}

export function isMapboxWebGLInitError(error: unknown): boolean {
  return error instanceof Error && error.message === MAPBOX_WEBGL_INIT_ERROR;
}

function clearMapContainer(container: MapboxMapOptions["container"]) {
  if (
    typeof container === "object" &&
    container !== null &&
    "replaceChildren" in container &&
    typeof container.replaceChildren === "function"
  ) {
    container.replaceChildren();
  }
}
