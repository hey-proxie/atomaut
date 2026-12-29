/**
 * Reads the arguments `pr-open` was given: the flags they name, the body they carry, and the usage printed when they are wrong.
 */
import { readFileSync } from "node:fs";

import type { BodyAndRest } from "../pulls/pr-open.types.ts";

export function messageOf(error: unknown) {
  return Error.isError(error) ? error.message : String(error);
}

/**
 * The value after a `--flag` (or `--flag=value`), or null.
 * @param commandArguments the arguments to search
 * @param flag the flag to look for, such as `--repo`
 */
export function flagAfter(commandArguments: string[], flag: string): string | null {
  const eq = commandArguments.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const flagIndex = commandArguments.indexOf(flag);
  return flagIndex !== -1 && flagIndex + 1 < commandArguments.length ? commandArguments[flagIndex + 1] : null;
}

/**
 * The body to check, read from the SAME flags `gh pr create`/`gh pr edit` themselves read -- never a
 * shape this wrapper invents. `null` when neither is given, which `main` treats as a hard refusal: a body
 * typed into `gh`'s own interactive editor cannot be checked synchronously before it is sent.
 * @param commandArguments the arguments after the mode; `--body` or `--body-file` names the body
 */
export function bodyFromArguments(commandArguments: readonly string[]): string | null {
  const bodyIndex = commandArguments.indexOf("--body");
  if (bodyIndex !== -1 && commandArguments[bodyIndex + 1] !== undefined) return commandArguments[bodyIndex + 1];
  const bodyFileIndex = commandArguments.indexOf("--body-file");
  if (bodyFileIndex !== -1 && commandArguments[bodyFileIndex + 1] !== undefined) {
    return readFileSync(commandArguments[bodyFileIndex + 1], "utf8");
  }
  return null;
}

export function usage() {
  return "Usage:\n"
    + "  node packages/agent-org/src/commands/pulls/pr-open-cli.ts create <gh pr create args...>   (checks --body/--body-file first)\n"
    + "  node packages/agent-org/src/commands/pulls/pr-open-cli.ts edit <pr-number> <gh pr edit args...>   (same check, same refusal)\n";
}

/** Whether `argument` names the body of `gh pr`. PURE. */
export const isBodyFlag = (argument: string | undefined): boolean => argument === "--body" || argument === "--body-file";

/** `invocation` sending `body`, with `added` flags: the worker's own file is not rewritten. PURE. */
export function withBody<T extends BodyAndRest>(invocation: T, body: string, added: readonly string[] = []): T {
  const kept = invocation.rest.filter((argument, at) => !isBodyFlag(argument) && !isBodyFlag(invocation.rest[at - 1]));
  return { ...invocation, body, rest: [...kept, "--body", body, ...added] };
}
