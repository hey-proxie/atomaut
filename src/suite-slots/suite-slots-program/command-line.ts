/**
 * What the command line of `suite-slots.ts` asks to be run.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { RunUnderSlotOptions } from "../suite-slots.types.ts";

/** The root of this repository's checkout: where the full suite's globs are relative to. */
const TOOL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** The full atomaut suite, as CI's `gate` runs it: every test file, one `node --test`. */
export const SUITE_COMMAND = Object.freeze({ command: process.execPath, args: ["--test", "src/**/*.test.ts"], cwd: TOOL_ROOT });

export const USAGE = "usage: node src/suite-slots/suite-slots.ts suite                     (the full atomaut suite, in a slot)\n"
  + "       node src/suite-slots/suite-slots.ts run [--label=<text>] -- <command> [args...]   (any full run, in a slot)\n";

/** The run that the arguments `sub` and `rest` ask for, or null for arguments that are not understood. */
export function runAsked(sub: string | undefined, rest: string[]): RunUnderSlotOptions | null {
  if (sub === "suite" && rest.length === 0) return { ...SUITE_COMMAND, label: "atomaut suite" };
  const split = rest.indexOf("--");
  const flags = sub === "run" && split !== -1 && rest[split + 1] !== undefined ? rest.slice(0, split) : null;
  if (flags === null || flags.some((flag) => !flag.startsWith("--label="))) return null;
  const label = flags.find((flag) => flag.startsWith("--label="))?.slice("--label=".length);
  return { command: rest[split + 1], args: rest.slice(split + 2), label };
}
