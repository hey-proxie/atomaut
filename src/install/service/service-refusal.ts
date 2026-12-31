import type { ServiceRefusalKind } from "./service-refusal.types.ts";

/** A service step that was refused, or that failed: the message says why, and `kind` whether the service runs all the same. */
export class ServiceRefusalError extends Error {
  override name = "ServiceRefusalError";
  readonly kind: ServiceRefusalKind;

  /**
   * @param message why the step was refused, or failed
   * @param kind how far the service got
   * @param options the error behind this one, when there is one
   */
  constructor(message: string, kind: ServiceRefusalKind = "not-done", options?: ErrorOptions) {
    super(message, options);
    this.kind = kind;
  }
}
