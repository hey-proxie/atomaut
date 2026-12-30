/**
 * The arguments of `check:changed`, and whether a run with them needs one of the host's suite slots.
 */

import { isInsideSlot } from "../../src/suite-slots/suite-slots-program.ts";
import type { CheckArguments } from "./arguments.types.ts";

/**
 * THE WHOLE RUN TAKES ONE OF THE HOST'S SUITE SLOTS, AT `nice -n 15 ionice -c 3` (A11-513), AS a11ign's `verify` DOES (#3536). Every ticket run calls this, and nothing limited how many ran
 * at once: on 2026-12-05 three suites and two typechecks ran together on the 16-core host, its load stood near 30 for over 25 minutes, and the board started nothing. The run re-starts ITSELF
 * under the slot (`src/suite-slots/suite-slots.ts`), so lint, typecheck and tests are all inside it, and the child, which has `ATOMAUT_SUITE_SLOT` set, does the work. A plan run (`--plan`) runs nothing
 * and takes no slot; a runner (`CI` set) is not this host, and `runUnderSlot` runs it as it is. Off Linux there is no host to share (`flock` and `ionice` are Linux's), so a contributor's
 * machine runs without a slot and says so. A slot is needed for these `argv` on this `platform` unless `environment` shows the run is already inside one.
 * @param argv the arguments after the script's name
 * @param environment the environment the run is started with
 * @param platform the platform the run is on
 * @returns whether the run needs a suite slot
 */
export function needsSlot(argv: readonly string[], environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  return platform === "linux" && !isInsideSlot(environment) && parseArguments(argv)?.plan !== true;
}

/**
 * The arguments of `argv` the CLI takes: `--plan`, `--fresh` (run every selected test, reuse none) and `--base <ref>`. Returns null for anything else, including a `--base` with no ref. `fresh` is there only when it was given.
 * pnpm hands the script a literal `--`, which is skipped.
 * @param argv the arguments after the script's name
 */
export function parseArguments(argv: readonly string[]): CheckArguments | null {
  let base: string | undefined;
  const flags = new Set<string>();
  for (let at = 0; at < argv.length; at += 1) {
    if (argv[at] === "--") continue;
    if (argv[at] === "--plan" || argv[at] === "--fresh") flags.add(argv[at]);
    else if (argv[at] === "--base" && argv[at + 1] !== undefined) base = argv[++at];
    else return null;
  }
  return { plan: flags.has("--plan"), base, ...(flags.has("--fresh") && { fresh: true as const }) };
}
