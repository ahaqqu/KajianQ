import * as v from "valibot";

/** A model config's price: micro-USD per million tokens, the unit the provider config
 * states and the adapter's cost arithmetic reads. Shared by the admin detail, which
 * re-reads a mirror row's payload with it, and the model-config catalog. */
export const ModelPriceSchema = v.object({
  in: v.pipe(v.number(), v.integer(), v.minValue(0)),
  out: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
