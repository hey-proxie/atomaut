import type { ServiceRefusalKind } from "./service-refusal.types.ts";

/** A service step that was refused, or that failed: the message says why, and `kind` whether the service runs all the same. */
export class ServiceRefusal extends Error {
  readonly kind: ServiceRefusalKind;

  /**
   * @param message why the step was refused, or failed
   * @param kind how far the service got
   */
  constructor(message: string, kind: ServiceRefusalKind = "not-done") {
    super(message);
    this.kind = kind;
  }
}
