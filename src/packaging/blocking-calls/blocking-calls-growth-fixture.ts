/** Test support: the blocking-calls baseline, and what a change added to it, as the unit and end-to-end tests both judge it. */
import { readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";

import { entriesOf, grownEntries, renamedSince } from "../moved-entries/moved-entries-fixture.ts";
import { gitBaseReads, textAtBaseFrom } from "../ratchets/shrinking-list-fixture.ts";
import type { BlockingBaseline, CallCounts, CountsChange, GrowthJudgement, GrowthMoves, GrowthOptions, GrowthReads } from "./blocking-calls-growth-fixture.types.ts";

export const BASELINE_FILE = "blocking-calls.baseline.json";

/** The first baseline. The list may only lose files: a file not here is refused wherever no base can be read. */
export const FIRST_BASELINE: readonly string[] = [
  "plugins/github/calls/command-exec.ts",
  "plugins/linear/key.ts",
  "src/ticket-mode/hook.ts",
  "src/ticket-mode/remote-access/pair-command.ts",
  "src/ticket-mode/plugin-settings/plugin-contract.ts",
  "src/ticket-mode/pool/pool-herdr.ts",
  "src/ticket-mode/pool-resume/pool-resume.ts",
  "src/ticket-mode/reviewer-port/reviewer-port.ts",
  "src/ticket-mode/ui-server.ts",
];

export const baselineIn = (root: string): BlockingBaseline => JSON.parse(readFileSync(join(root, BASELINE_FILE), "utf8"));

export const gitGrowthReads: GrowthReads = { ...gitBaseReads, renamed: renamedSince };

/** The files `current` lists that `earlier` did not, a moved file's new path not among them (`moves` says where to look): what a change added to the baseline, which nothing excuses. */
export const grownFrom = (current: readonly string[], earlier: readonly string[], moves: GrowthMoves): string[] =>
  grownEntries({ earlier: entriesOf(earlier), current: entriesOf(current), ...moves });

/**
 * The files the baseline gained against the base of `repository`, empty when it held or shrank. A base with no baseline yet is judged against the first one.
 * @param repository the checkout whose change is judged
 * @param options the options of the judgement
 * @param options.environment the environment the base is read under
 * @param options.reads what answers for git
 */
export function growthAgainstBase(repository: string, { environment = process.env, reads = gitGrowthReads }: GrowthOptions = {}): GrowthJudgement {
  const atBase = textAtBaseFrom(reads)(repository, BASELINE_FILE, environment);
  const current = baselineIn(repository).files;
  if ("unreadable" in atBase) return { grown: grownFrom(current, FIRST_BASELINE, { repo: repository }), judged: `against the first baseline only (${atBase.unreadable})` };
  const earlier = atBase.text === null ? FIRST_BASELINE : (JSON.parse(atBase.text) as BlockingBaseline).files;
  return { grown: grownFrom(current, earlier, { repo: repository, renamed: reads.renamed(repository, atBase.ref) }), judged: "against the base" };
}

export const baselineText = (files: readonly string[]): string => JSON.stringify({ files, commands: {} });

/**
 * The modules whose count of synchronous calls rose against the base of `repository`, or that the base did not list. A moved module answers with its new path. A base with no counts yet, and one that cannot be read, judge nothing: the board's guard holds each count to its module either way.
 * @param repository the checkout whose change is judged
 * @param options the options of the judgement
 * @param options.environment the environment the base is read under
 * @param options.reads what answers for git
 */
export function countsGrowthAgainstBase(repository: string, { environment = process.env, reads = gitGrowthReads }: GrowthOptions = {}): GrowthJudgement {
  const atBase = textAtBaseFrom(reads)(repository, BASELINE_FILE, environment);
  if ("unreadable" in atBase) return { grown: [], judged: `not judged (${atBase.unreadable})` };
  const earlier = atBase.text === null ? undefined : (JSON.parse(atBase.text) as BlockingBaseline).fileCalls;
  if (earlier === undefined) return { grown: [], judged: "not judged: the base has no counts yet" };
  const current = baselineIn(repository).fileCalls ?? {};
  const grown = grownEntries({ earlier, current, repo: repository, renamed: reads.renamed(repository, atBase.ref) });
  return { grown: grown.filter((file) => !isSplitWithinItsTotal(file, { earlier, current })), judged: "against the base" };
}

/**
 * Whether `file` only holds calls of a module that was split: `x.ts`, which the base counted, and the modules in its own folder `x/` together make no more calls than they did there.
 * @param file a module whose count rose, or that the base did not count
 * @param counts the counts before and after the change
 * @param counts.earlier the base's counts
 * @param counts.current the change's counts
 */
function isSplitWithinItsTotal(file: string, { earlier, current }: CountsChange): boolean {
  return splitModulesOf(file).some((whole) => Object.hasOwn(earlier, whole) && callsOfSplit(whole, current) <= callsOfSplit(whole, earlier));
}

/** The modules `file` may be a part of: itself, and for each folder it is in, the module beside that folder with its name. */
function splitModulesOf(file: string): string[] {
  const folders = dirname(file).split("/");
  return [file, ...folders.map((_, at) => `${folders.slice(0, at + 1).join("/")}.ts`)];
}

/** The calls `counts` has for `whole` and for every module in the folder of its name. */
function callsOfSplit(whole: string, counts: CallCounts): number {
  const folder = `${whole.slice(0, -extname(whole).length)}/`;
  return Object.entries(counts).filter(([path]) => path === whole || path.startsWith(folder)).reduce((sum, [, count]) => sum + count, 0);
}
