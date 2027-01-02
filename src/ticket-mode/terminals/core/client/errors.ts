/** A core's answer that was an error. No message of one is ever quoted: a message may hold what was typed. */
import type { RefusedAs } from "./index.types.ts";

/** The core answered, and the answer was an error of this `kind`: nothing was done. */
export class HcRefusedError extends Error {
  override readonly name = "HcRefusedError";
  readonly kind: string;

  constructor(message: string, options: RefusedAs) {
    super(message, options);
    this.kind = options.kind;
  }
}
