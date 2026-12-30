/** The most faults a run of `break-check` tries (HEY-575): `atomaut.breakCheckFaults` of the `package.json` at the checkout's root, so that the setting travels with the branch. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { attempt, attemptAsync } from "../../lib/attempt.ts";
import type { Manifest } from "./chosen-faults.types.ts";

const DEFAULT_MOST = 60;
const BYTE_ORDER_MARK = "\u{FEFF}";
const KEY = "`atomaut.breakCheckFaults` in the checkout's package.json";

/** The number the checkout at `root` sets, or why what it says is no number of faults. */
export async function mostFaultsOf(root: string): Promise<number | string> {
  const read = await attemptAsync(() => readFile(join(root, "package.json"), "utf8"));
  return mostFaultsIn(read.ok ? read.value : null);
}

/** The number the `package.json` text `manifest` sets, null for a checkout with none, or why what it sets cannot be used. It is 60 where nothing is set, a text that is not JSON included: a check that ran before goes on running. */
export function mostFaultsIn(manifest: string | null): number | string {
  if (manifest === null) return DEFAULT_MOST;
  const parsed = attempt(() => JSON.parse(manifest.replace(BYTE_ORDER_MARK, "")) as Manifest | null);
  const set = parsed.ok ? parsed.value?.atomaut?.breakCheckFaults : undefined;
  if (set === undefined) return DEFAULT_MOST;
  return typeof set === "number" && Number.isSafeInteger(set) && set >= 1 ? set : `${KEY} is ${JSON.stringify(set)}, and it must be a whole number of at least 1`;
}
