/** Which product and tools the smoke start of a seat kind exercises. */
import { present } from "../lib/present.ts";
import { SMOKES } from "./host-seams.ts";
import type { SmokeEntry, SmokeKind } from "./index.types.ts";

/**
 * The product and the tools a smoke start of `kind` exercises. {@link SMOKES} has one entry for each kind.
 * @param kind the seat kind that is smoke-started
 */
export function smokeEntryOf(kind: SmokeKind): SmokeEntry {
  return present(SMOKES.find((entry) => entry.kind === kind), "the smoke entry of the seat kind");
}
