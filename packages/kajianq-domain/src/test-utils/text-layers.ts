/**
 * The chunk-metadata text-layer producer, re-exported for test fixtures outside
 * this package. The package's root entry would pull the whole domain graph into
 * a consumer's test; this exposes only the pure module that owns the layer shape.
 */
export { withTextLayers } from "../chunk-text-layers";
