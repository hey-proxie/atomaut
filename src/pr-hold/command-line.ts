/**
 * The hold command's line: its exit codes, the pull request and repository the line names (refused unless the project declares that
 * repository), the `--until` condition it may carry, and the usage text printed when the line names no pull request.
 */
import { parseWaits } from "../holds/wait-condition.ts";
import { flagValue } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { DeclaredRepository, HoldRepositoryResult, RepositoryAsk, UntilCondition } from "./command-line.types.ts";
import type { HeldPr } from "./host-reads.types.ts";

export const EXIT = { DONE: 0, REFUSED: 1, CANNOT_ASK: 2, DISPLACED_NOT_HELD: 3 };

/**
 * THE PULL REQUEST THE COMMAND LINE NAMES (#3479): `<n>` or `owner/repo#<n>`, and `--repo-key=<key>`. A line that names none, or a repository the
 * project does not declare, is a refusal and the command ends here with nothing written.
 * @param argv @returns {HeldPr}
 */
export function pullRequestOf(argv: readonly string[]): HeldPr {
  const named = /^(?:([\w.-]+\/[\w.-]+)#)?(\d+)$/.exec(argv.slice(2).find((a) => /^(?:[\w.-]+\/[\w.-]+#)?\d+$/.test(a)) ?? "");
  const number = Number(named?.[2]);
  if (!named || !Number.isSafeInteger(number) || number <= 0) {
    refuseAndExit(usage(), EXIT.CANNOT_ASK);
  }
  const where = holdRepository({ key: flagValue(argv, "repo-key"), ref: named[1] ?? null }, homeProjectDeclaration().code);
  if ("error" in where) {
    refuseAndExit(where.error, EXIT.CANNOT_ASK);
  }
  return { number, ...where };
}

export function refuseAndExit(message: string, code: number): never {
  throw new CommandStopError(message, code);
}

/**
 * WHICH REPOSITORY A HOLD IS ABOUT, resolved through the project declaration and REFUSED when the project does not declare it (#3479).
 * Every `gh` call here is aimed at the answer, so a key can never fall back to the first repository's pull request of the same number.
 * @param asked the `--repo-key=` value and the positional `owner/repo` of `owner/repo#n`
 * @param asked.key the `--repo-key=` value, or `undefined`
 * @param asked.ref the positional `owner/repo` of `owner/repo#n`, or `null`
 * @param code the repositories the project declares, each with its key and `owner/repo`
 */
export function holdRepository({ key, ref }: RepositoryAsk, code: readonly DeclaredRepository[]): HoldRepositoryResult {
  const byKey = key === undefined ? undefined : code.find((entry) => entry.key === key);
  const byRef = ref === null ? undefined : code.find((entry) => entry.repo === ref);
  const isUnmatched = (key !== undefined && !byKey) || (ref !== null && !byRef);
  if (isUnmatched) return { error: undeclaredRefusal(key === undefined || byKey ? ref : `--repo-key=${key}`, code) };
  if (byKey && byRef && byKey !== byRef) {
    return { error: `REFUSING: --repo-key=${key} names ${byKey.repo} and the pull request names ${ref}; they are two repositories. Say one.` };
  }
  const found = byKey ?? byRef ?? code.find((entry) => entry.key === "");
  return found ? { repo: found.repo, key: found.key } : { error: undeclaredFirstRefusal(code) };
}

function undeclaredRefusal(named: string | null, code: readonly DeclaredRepository[]): string {
  return `REFUSING: ${named} is not a repository this project declares, so nothing was written. Declared: ${declaredList(code)}.`;
}

function undeclaredFirstRefusal(code: readonly DeclaredRepository[]): string {
  return `REFUSING: the project declares no first code repository. Declared: ${declaredList(code)}.`;
}

function declaredList(code: readonly DeclaredRepository[]): string {
  return code.map((entry) => `${entry.key === "" ? "(none: the first)" : entry.key} = ${entry.repo}`).join(", ");
}

function usage() {
  return "usage: pr-hold.ts <pr-number | owner/repo#n> [--repo-key=<key>] [--session=<name>] [--release] [--steal] [--until=<state> <ref> | manual]\n"
    + "  with --session: takes the hold (or releases it with --release)\n"
    + "  without       : reports who holds it and writes nothing";
}

/**
 * WHAT THE HOLD WAITS FOR, validated BEFORE anything is written (#2996): `--until=closed #2867`, or `manual`, or nothing. A value outside the grammar is
 * refused, because `Waiting-for: soon` is the sentence the grammar exists to end, and a refusal after the label was taken would leave a hold nobody can read.
 * @param argv the command line, as `process.argv` gives it
 */
export function untilOf(argv: readonly string[]): UntilCondition {
  const value = flagValue(argv, "until");
  if (value === undefined) return { value: null };
  const [wait, ...extra] = parseWaits(`Waiting-for: ${value}`);
  if (wait && extra.length === 0 && wait.state !== "unreadable") return { value };
  return { value: null, error: `REFUSING --until=${JSON.stringify(value)}: it is not a condition the gate can read. Use \`closed #<n>\`, \`merged #<n>\`, `
    + "`labelled <label> #<n>`, `unlabelled <label> #<n>` (a reference is `#n` or `owner/repo#n`), or `manual`, which is counted and expires after 4 hours." };
}
