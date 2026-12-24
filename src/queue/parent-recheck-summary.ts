#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: read a node:test TAP log and print its failing subtests by name -- #744, never a fixed tail
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";

/**
 * The identity a `not ok` line names, stripped of the number that can differ between two runs of the SAME
 * test -- #1359. The parent and the push are different commits, potentially with tests added or removed
 * between them, so raw `node:test` numbering is not a safe key for "is this the same test". `"not ok 722
 * - the README's quickstart workflow is one a stranger can actually paste"` becomes `"the README's
 * quickstart workflow is one a stranger can actually paste"`.
 * @param notOkLine the `not ok` line, with its number
 */
export function testIdentity(notOkLine: string): string {
  return notOkLine.replace(/^not ok \d+\s*-?\s*/, "").trim();
}

/**
 * Prints the failing subtests, then the `RECHECK_RESULT` line that the workflow captures to decide `result=fail` or `result=unknown`, so that line's text must not change.
 */
function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/queue/parent-recheck-summary.ts <log-file>" });
  const path = process.argv[2];
  if (!path) {
    reportMissingLogPath();
    return;
  }
  const text = readFileSync(path, "utf8");
  printSummary(summarizeTestLog(text));
}

function reportMissingLogPath(): void {
  process.stderr.write("usage: node packages/agent-org/src/queue/parent-recheck-summary.ts <log-file>\n");
  process.exitCode = 2;
}

function printSummary(summary: ReturnType<typeof summarizeTestLog>): void {
  const { verdict, notOkLines, failCount, reason } = summary;
  if (verdict === "fail") {
    process.stdout.write(`# fail ${failCount ?? notOkLines.length}\n`);
    for (const line of notOkLines) process.stdout.write(`${line}\n`);
  } else {
    process.stdout.write(`UNKNOWN: ${reason}\n`);
  }
  process.stdout.write(`RECHECK_RESULT=${verdict}\n`);
}

/**
 * Pure. `text` is a `node:test` TAP log (`pnpm test`'s own stdout+stderr, redirected). Returns `fail` only
 * when a real failing subtest can be NAMED; anything else -- a log with no TAP summary at all, a `# fail
 * N` line with N > 0 but no matching `not ok` (a truncated or malformed capture) -- is `unknown`, never
 * `fail`, because a verdict this function cannot back up must not be recorded as though it
 * could. See `trunk-red.ts`'s `attributionOf`: `unknown` is its own answer, never read as inherited (which
 * would send the fix to nobody in particular) and never as this merge's own (which would blame it).
 * Every `not ok` line is read wherever it falls, never a fixed tail: the last lines of a long run are trailing passing subtests, so the function never needs to know how long a run is.
 * @param text the log, as text
 */
export function summarizeTestLog(text: string): { verdict: "fail" | "unknown"; notOkLines: string[]; failCount: number | null; reason: string | null; } {
  const notOkLines = text.split("\n").filter((line) => /^not ok \d+/.test(line));
  const failCount = failCountOf(text);
  if (notOkLines.length > 0) {
    return { verdict: "fail", notOkLines, failCount, reason: null };
  }
  const reason = failCount !== null && failCount > 0 ? mismatchedSummaryReason(failCount) : unrecognisedLogReason();
  return { verdict: "unknown", notOkLines: [], failCount, reason };
}

function failCountOf(text: string): number | null {
  const failMatch = /^# fail (\d+)/m.exec(text);
  return failMatch ? Number(failMatch[1]) : null;
}

function mismatchedSummaryReason(failCount: number): string {
  return `the log states "# fail ${failCount}" but names no "not ok" line -- the summary line and `
    + "the detail lines disagree, so neither is trusted alone";
}

function unrecognisedLogReason(): string {
  return "no \"not ok\" line or \"# fail N > 0\" summary found in the log -- this is not a node:test TAP "
    + "failure this function recognises, so the cause cannot be named";
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
