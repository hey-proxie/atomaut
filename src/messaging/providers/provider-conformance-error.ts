import { ConformanceError } from "./conformance-error.ts";
import type { SuiteTally } from "./provider-contract.types.ts";

/** A messaging provider that failed its conformance test. */
export class ProviderConformanceError extends ConformanceError {
  override name = "ProviderConformanceError";

  constructor(tally: SuiteTally) {
    super("provider failed conformance", tally);
  }
}
