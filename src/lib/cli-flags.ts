/**
 * COPIED FROM `scripts/cli-flags.ts` at a9ae7147d (#2658, child 3g of #69; ADR 0040, decision 4): the tool's own copy, so `agent-org` imports nothing outside its package. The product keeps its original and the two can drift, with no cross-repository pin: `copies-drifted` in `src/org-health.ts` reads them.
 * CHANGED FROM THE ORIGINAL, 134 NAMED LINES: `distance`'s signature, JSDoc `@param` line and body lines, whose locals `a` `b` `i` `j` are now `typed` `known` `typedIndex` `knownIndex` (A11-528), with its row now built in `nextRow`, and the entry path, now read in `invokedUrl` (A11-524); its comments, which this repository's lint wants in blocks on declarations.
 * ==== end of copy header ====
 */
// @ts-check

/**
 * Imports `node:` built-ins only: the root scripts that run before `node_modules` exists load this file, and they cannot import a package.
 * Do not write the entry-guard comparison out in a comment: `generate-commands-doc.ts` reads that text as a command and asks for a command header.
 */
import { basename } from "node:path";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { DistanceStep, RefuseUnknownFlagsOptions } from "./cli-flags.types.ts";

/** How far apart two flags may be and still be worth suggesting. One typo, or one word. */
const NEAR = 4;

/**
 * `--name=value`'s value, or `undefined` if `--name=` was never passed. It slices after the prefix rather than splitting on `=`, because a split cut `--url=http://host?a=b` short.
 * @param argv the arguments to search
 * @param name the flag's name, without its dashes or `=`
 */
export function flagValue(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit === undefined ? undefined : hit.slice(prefix.length);
}

/**
 * Refuse, naming the flag and what this command does take. Exits 2; does not return on failure.
 * Every CLI here ignores a flag it does not read, so a mistyped one would run the default and report success; the refusal names the cause instead.
 * The known list is passed in rather than read from the caller's source, because a helper in another module can consume flags the caller never names; `cli-flags.test.ts` pins the explicit list equal to the source.
 * It runs only when this module is the command: an entry guard that ran on import would inspect the importing process's flags.
 * @param known every flag this command reads, `--name` or `--name=`
 * @param options the options object; its fields follow
 * @param options.entry the caller's `import.meta.url`, required and never defaulted: a missing entry makes the guard silently never fire
 * @param options.argv the arguments to check; the process's own by default
 * @param options.command the npm script's name, not the file's, since that is what a human retypes; it defaults to the script's basename
 */
export function refuseUnknownFlags(known: string[], { entry, argv = process.argv.slice(2), command }: RefuseUnknownFlagsOptions) {
  if (!entry) {
    throw new TypeError("refuseUnknownFlags needs { entry: import.meta.url } — without it the guard runs "
      + "on import and inspects the importing process's flags");
  }
  if (entry !== invokedUrl()) return;
  const unknown = unknownFlags(argv, known);
  if (unknown.length === 0) return;
  printUnknownFlags(unknown, known, command);
  process.exit(2);
}

function printUnknownFlags(unknown: string[], known: string[], command: string | undefined): void {
  const name = command ?? basename(process.argv[1] ?? "this command");
  for (const flag of unknown) {
    const near = didYouMean(flag, known);
    console.error(`  ${name}: unknown flag ${flag}${near ? ` — did you mean ${near}?` : ""}`);
  }
  console.error(acceptedFlagsLine(known));
  console.error("  Refusing rather than ignoring it: an ignored flag runs the default and reports success.");
}

/**
 * The "It takes" line. A command with no flags says so, since an empty list reads like the guard failed to find its own list.
 * @param known every flag this command reads, `--name` or `--name=`
 */
function acceptedFlagsLine(known: string[]): string {
  // eslint-disable-next-line unicorn/prefer-simple-sort-comparator -- the order must stay code-unit order, which localeCompare would change
  const accepted = known.map(nameOf).toSorted((left, right) => (left < right ? -1 : 1));
  return accepted.length === 0
    ? "  It takes no flags at all."
    : `  It takes: ${accepted.join(" ")}`;
}

/**
 * The invoking script's REAL path as a URL, so a symlinked `argv[1]` still matches `entry`: without it the flag guard returns early and a mistyped flag is ignored, since npm's `.bin` links are symlinks. Call sites still on the plain comparison are listed in `KNOWN_PLAIN_ENTRY_GUARDS` in `entry-points.test.ts`.
 * An unresolvable path is compared as given, so the guard stays inert with no script rather than fatal.
 */
function invokedUrl(): string {
  try {
    return process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
  } catch {
    return pathToFileURL(process.argv[1] ?? "").href;
  }
}

/**
 * The flag name alone: `--shard=0/4` and `--shard` both name `--shard`.
 * @param argument the flag as typed, with its `=value` if it has one
 */
export function nameOf(argument: string): string {
  const equals = argument.indexOf("=");
  return equals === -1 ? argument : argument.slice(0, equals);
}

/**
 * The closest known flag, when there is one close enough to be a likely typo rather than a guess.
 * @param flag the flag as the user typed it
 * @param known every flag this command reads, `--name` or `--name=`
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- the name is compared by name with the toolchain copy in bootstrap-copies-match-toolchain.test.ts
export function didYouMean(flag: string, known: string[]): string | undefined {
  const ranked = known.map(nameOf)
    .map((candidate) => ({ candidate, gap: distance(flag, candidate) }))
    .toSorted((left, right) => left.gap - right.gap);
  return ranked[0] && ranked[0].gap <= NEAR ? ranked[0].candidate : undefined;
}

/**
 * Levenshtein, small and iterative — the inputs are flag names, never long strings.
 * @param typed the flag as the user typed it
 * @param known one known flag name
 */
function distance(typed: string, known: string): number {
  let previous = Array.from({ length: known.length + 1 }, (_unused, index) => index);
  for (let typedIndex = 1; typedIndex <= typed.length; typedIndex += 1) {
    previous = nextRow(previous, typed, { known, typedIndex });
  }
  return previous[known.length];
}

function nextRow(previous: number[], typed: string, { known, typedIndex }: DistanceStep): number[] {
  const row = [typedIndex];
  for (let knownIndex = 1; knownIndex <= known.length; knownIndex += 1) {
    row[knownIndex] = Math.min(row[knownIndex - 1] + 1, previous[knownIndex] + 1,
      previous[knownIndex - 1] + (typed[typedIndex - 1] === known[knownIndex - 1] ? 0 : 1));
  }
  return row;
}

/**
 * Which of `argv` are flags this command does not know. Pure, so it is testable without a process.
 *
 * A bare `--` is npm's separator and never a flag. Anything not starting with `-` is positional — a URL, a worker address, a page path — and is not this guard's business.
 *
 * Single-dash flags are inspected too: an Ansible-style `-e` once passed unrefused and the authorisation it carried was lost. Nothing positional begins with a dash and a letter, which is what makes refusing it safe.
 * @param argv the arguments the command was given
 * @param known every flag this command reads, `--name` or `--name=`
 */
export function unknownFlags(argv: string[], known: string[]): string[] {
  const accepted = new Set(known.map(nameOf));
  return argv
    .filter((argument) => argument !== "--" && (argument.startsWith("--") || /^-[A-Za-z]/.test(argument)))
    .map(nameOf)
    .filter((flag) => !accepted.has(flag));
}
