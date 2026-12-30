/** Whether a key can be read from where the block says. */

import type { OnboardStepDependencies } from "../../../src/plugins/manifest/module.types.ts";
import { keyOf } from "../checks.ts";
import type { KeySource } from "../index.types.ts";

export function isReadable(source: KeySource, dependencies: OnboardStepDependencies): boolean {
  try {
    keyOf(source, dependencies);
    return true;
  } catch {
    return false;
  }
}
