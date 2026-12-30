// @ts-check

import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { rows } from "./plugins/rows.ts";
import { REPO } from "./project/project-identity.ts";
import { BLOCKED_LABEL } from "./project/project-vocabulary.ts";
import type { StartabilityFacts, Verdict } from "./row-reachability.types.ts";
import { subjectAndRegionFacts } from "./row-reachability/tree-facts.ts";
import { contendedVerdict, examinedNothing, EXIT, finishedRowVerdict, lookupFailedVerdict, obstructionLines, startableLines } from "./row-reachability/verdict-lines.ts";

/**
 * Refuses unknown flags here: the cli-flags census test cannot see top-level scripts/, so this file guards its own flags.
 */
export function main() {
  refuseUnknownFlags(["--row"], { entry: new URL("row-reachability.ts", import.meta.url).href, command: "node packages/agent-org/src/row-reachability.ts" });
  const row = rowFromArgv(process.argv.slice(2));
  if (!row) exitWithUsage();
  printVerdict(verdictOf(row));
}

function rowFromArgv(argv: string[]): number {
  return Number(argv.map((a) => a.replace(/^--row=/, "")).find((a) => /^\d+$/.test(a)));
}

function exitWithUsage(): void {
  console.error("Usage: node packages/agent-org/src/row-reachability.ts <issue-number>\n"
    + "Answers whether a row can be STARTED today, computed from the tree rather than from its labels.");
  process.exit(EXIT.CANNOT_ASK);
}

function printVerdict(verdict: Verdict): void {
  const write = verdict.code === EXIT.STARTABLE ? console.log : console.error;
  for (const line of verdict.lines) write(line);
  process.exit(verdict.code);
}

function verdictOf(row: number): Verdict {
  try {
    return startability(facts(row));
  } catch (error) {
    return unreadableVerdict(row, error);
  }
}

function unreadableVerdict(row: number, error: unknown): Verdict {
  const verdict = startability({ row, subjectsMissing: null, heldRegions: null,
    examined: { paths: 0, symbols: 0 } });
  verdict.lines.push(`  ${String(error).slice(0, 200)}`);
  return verdict;
}

/**
 * Reads the row's body and its record. A row can be blocked by another row, which neither its region nor its symbols show, so the blocked label is read: it is the same record row-claim trusts for in-progress. The issue's state comes from the same query, and a finished row must not read as startable.
 *
 * @param row the issue number
 */
function facts(row: number) {
  const issue = rows().rowFactsIn({ repo: REPO, number: row });
  const body = issue.body ?? "";
  const blockedLabel = (issue.labels ?? []).some((label) => label?.name === BLOCKED_LABEL);
  const state = typeof issue.state === "string" ? issue.state : undefined;
  const closedAt = typeof issue.closedAt === "string" ? issue.closedAt : undefined;
  return { row, blockedLabel, state, closedAt, ...subjectAndRegionFacts(body) };
}

/**
 * The verdict from the facts. A null lookup means it failed and is never read as an empty answer. It reports and never refuses a claim: a check that blocks on an inference this coarse gets bypassed and then is not consulted at all. A closed row gets no verdict at all, since a note beside a green light is still a green light. The answer is computed when it is asked and not recorded as a label, because a hand-applied label drifts once its branch merges and then reads as current.
 *
 * @param checked what the checks found
 * @param checked.row the issue number
 * @param checked.subjectsMissing the symbols not on main, with the refs that carry them, or null when a lookup failed
 * @param checked.heldRegions the declared paths that unmerged branches hold, or null when a lookup failed
 * @param checked.blockedLabel whether the row carries the blocked label
 * @param checked.examined how much was examined, as counts
 * @param checked.state the issue state
 * @param checked.closedAt when the issue closed
 */
export function startability({ row, subjectsMissing, heldRegions, examined, blockedLabel, state, closedAt }: StartabilityFacts): Verdict {
  if (state && state !== "OPEN") return finishedRowVerdict(row, state, closedAt);
  if (subjectsMissing === null || heldRegions === null) return lookupFailedVerdict(row);
  const nothingToCheck = examinedNothing(row, examined);
  if (nothingToCheck) return nothingToCheck;
  const lines = obstructionLines({ blockedLabel, subjectsMissing, heldRegions });
  if (blockedLabel || subjectsMissing.length > 0) return { code: EXIT.BLOCKED, lines };
  if (heldRegions.length > 0) return { code: EXIT.STARTABLE, lines: [...lines, ...contendedVerdict(row, heldRegions)] };
  return { code: EXIT.STARTABLE, lines: startableLines(row, examined) };
}
