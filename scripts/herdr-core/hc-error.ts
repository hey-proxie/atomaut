/** An answer of `hc` that was an error, with its stable kind. */
import type { HcErrorOptions } from "./index.types.ts";

export class HcError extends Error {
  override readonly name = "HcError";
  readonly kind: string;

  constructor(message: string, options: HcErrorOptions) {
    super(message, options);
    this.kind = options.kind;
  }
}
