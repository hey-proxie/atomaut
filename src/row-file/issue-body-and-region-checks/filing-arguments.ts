/**
 * The filing's command line, read the way `gh` reads it (body, title, session) and rewritten for `gh issue create` with the Filed-by line.
 */
import { readFileSync } from "node:fs";

import { DISTINCT_FROM_FLAG } from "../../duplicate-row.ts";
import type { BodyFlag } from "./filing-arguments.types.ts";
import { ALLOW_SAME_TITLE_FLAG, READY_FLAG, ROADMAP_FLAG, TRACKER_FLAG } from "./filing-flags.ts";

/**
 * The body text THIS invocation would file, read from its own argv exactly the way `gh issue create`
 * itself would: `--body <text>`, `--body=<text>`, `--body-file <path>`, or `--body-file=<path>`. `null`
 * when none of the four forms is present -- this tool has nothing to check, and says so rather than
 * guessing or letting `gh` file an unchecked body.
 *
 * A `--body-file` value of `-` (gh's own convention for "read stdin") is read as `null` rather than as a
 * literal filename: this wrapper runs synchronously and has no stdin capture of its own, and misreading
 * `-` as a path would throw `ENOENT` on a caller doing exactly what `gh`'s own docs describe.
 * @param argv the command's arguments, read the way `gh` reads them
 */
export function bodyFromArgv(argv: string[]): string | null {
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex++) {
    const flag = bodyFlagAt(argv, argumentIndex);
    if (flag !== undefined) return flag.body;
  }
  return null;
}

/**
 * The body an argument at `argumentIndex` gives, or `undefined` when that argument is not a body flag. `body` is null when a body flag names no readable text.
 * @param argv the arguments
 * @param argumentIndex the argument to read
 */
function bodyFlagAt(argv: string[], argumentIndex: number): BodyFlag | undefined {
  const argument = argv[argumentIndex];
  if (argument === "--body") return { body: argv[argumentIndex + 1] ?? null };
  if (argument.startsWith("--body=")) return { body: argument.slice("--body=".length) };
  if (argument.startsWith("--body-file=")) return { body: bodyFileText(argument.slice("--body-file=".length)) };
  if (argument !== "--body-file") return undefined;
  const path = argv[argumentIndex + 1];
  return { body: path ? bodyFileText(path) : null };
}

function bodyFileText(path: string): string | null {
  return path === "-" ? null : readFileSync(path, "utf8");
}

/**
 * The `--session=<name>` value, or `null` when absent -- the same convention `row-claim.ts` requires for
 * dispatch/claim/decline, reused rather than a second, independently-typed flag.
 * @param argv the filing command's arguments
 */
export function sessionFromArgv(argv: string[]): string | null {
  const flag = argv.find((a) => a.startsWith("--session="));
  return flag ? flag.slice("--session=".length) : null;
}

/**
 * `argv` with any `--body`/`--body-file` form removed and replaced by a single `--body <augmentedBody>`,
 * and `--session=`/`--ready`/`--tracker=` removed entirely -- `gh issue create` knows neither and would refuse them
 * as unknown flags. Every other argument (title, labels, ...) passes through in its original position,
 * unchanged.
 * @param argv the filing command's arguments
 * @param session the session that files the row
 * @param body the body BEFORE augmentation
 */
export function withFiledBy(argv: string[], session: string, body: string): string[] {
  const kept = [];
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex++) {
    if (OWN_VALUE_FLAGS.has(argv[argumentIndex])) argumentIndex += 1;
    else if (!isOwnFlag(argv[argumentIndex])) kept.push(argv[argumentIndex]);
  }
  kept.push("--body", appendFiledBy(body, session));
  return kept;
}

const OWN_VALUE_FLAGS: ReadonlySet<string> = new Set(["--body", "--body-file", "--session"]);

function isOwnFlag(argument: string): boolean {
  const prefixes = ["--body=", "--body-file=", "--session=", TRACKER_FLAG, ROADMAP_FLAG, DISTINCT_FROM_FLAG];
  return prefixes.some((prefix) => argument.startsWith(prefix)) || argument === READY_FLAG || argument === ALLOW_SAME_TITLE_FLAG;
}

/**
 * `body` with a trailing `Filed-by: <session>` line. Appended after the
 * body's own trailing whitespace is trimmed, so it always lands on its own line regardless of whether the
 * caller's body already ended with one.
 * @param body the body as written
 * @param session the session that files the row
 */
export function appendFiledBy(body: string, session: string): string {
  return `${body.replace(/\s+$/, "")}\n\nFiled-by: ${session}\n`;
}

/**
 * The title this invocation would file, in every spelling `gh issue create` takes: `--title X`, `--title=X`, `-t X`, `-t=X`, `-tX`. The last one
 * given wins, as `gh` takes it. `null` when there is none (`--web`/`--editor` file nothing from argv): then there is no title to compare.
 * @param argv the filing command's arguments
 */
export function titleFromArgv(argv: string[]): string | null {
  let title = null;
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex++) {
    const argument = argv[argumentIndex];
    if (argument === "--title" || argument === "-t") title = argv[argumentIndex + 1] ?? title;
    else if (argument.startsWith("--title=")) title = argument.slice("--title=".length);
    else if (argument.startsWith("-t=")) title = argument.slice("-t=".length);
    else if (/^-t[^-=]/.test(argument)) title = argument.slice("-t".length);
  }
  return title;
}
