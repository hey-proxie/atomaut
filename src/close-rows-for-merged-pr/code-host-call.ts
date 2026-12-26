import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import { rows } from "../plugins/rows.ts";

/**
 * The code host's runner for every call this file makes, guarded by the leak guard (#1053) in the runner rather than per call site, so a call added later is covered too. Each answer is trimmed.
 * @param commandArguments the arguments of the `gh` call
 */
export const gh = (commandArguments: string[]) => rows().runnerWith({ guard: (given) => assertNoLeakInArgv(rows().command, [...given]) })(commandArguments).trim();
