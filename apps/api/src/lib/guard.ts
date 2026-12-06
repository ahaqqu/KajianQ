import { Hono, type Context } from "hono";
import type { ApiEnv } from "../env";

export type { ApiEnv } from "../env";

/** The router's handler context, exported so a route helper can name it without a
 * second import of the bindings. */
export type ApiContext = Context<ApiEnv>;

/** Route-module factory carrying the app's bindings/variables generics. */
export function newRouter(): Hono<ApiEnv> {
  return new Hono<ApiEnv>();
}
