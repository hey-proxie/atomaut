/** Test support: the blocking-calls baseline, and what a change added to it, as the unit and end-to-end tests both judge it. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { entriesOf, grownEntries, renamedSince } from "./moved-entries-fixture.ts";
import { gitBaseReads, textAtBaseFrom } from "./shrinking-list-fixture.ts";
import type { BaseReads } from "./shrinking-list-fixture.types.ts";

export const BASELINE_FILE = "blocking-calls.baseline.json";

export type BlockingBaseline = { files: string[]; commands: Record<string, string> };

/** The first baseline. The list may only lose files: a file not here is refused wherever no base can be read. */
export const FIRST_BASELINE: readonly string[] = [
  "plugins/github/calls/command-exec.ts",
  "plugins/linear/key.ts",
  "src/ticket-mode/hook.ts",
  "src/ticket-mode/pair-command.ts",
  "src/ticket-mode/plugin-settings/plugin-contract.ts",
  "src/ticket-mode/pool/pool-herdr.ts",
  "src/ticket-mode/pool-resume/pool-resume.ts",
  "src/ticket-mode/reviewer-port/reviewer-port.ts",
  "src/ticket-mode/ui-server.ts",
];

export const baselineIn = (root: string): BlockingBaseline => JSON.parse(readFileSync(join(root, BASELINE_FILE), "utf8"));

/** What judging the baseline asks of git: the base, and the files renamed since it. */
export type GrowthReads = BaseReads & Readonly<{ renamed: (repo: string, ref: string) => ReadonlyMap<string, string> }>;

export const gitGrowthReads: GrowthReads = { ...gitBaseReads, renamed: renamedSince };

/** The files `current` lists that `earlier` did not, a moved file's new path not among them (`moves` says where to look): what a change added to the baseline, which nothing excuses. */
export const grownFrom = (current: readonly string[], earlier: readonly string[], moves: { repo: string; renamed?: ReadonlyMap<string, string> }): string[] =>
  grownEntries({ earlier: entriesOf(earlier), current: entriesOf(current), ...moves });

/**
 * The files the baseline gained against the base of `repo`, empty when it held or shrank. A base with no baseline yet is judged against the first one.
 * @param repo the checkout whose change is judged
 * @param env the environment the base is read under
 * @param reads what answers for git
 */
export function growthAgainstBase(repo: string, env: NodeJS.ProcessEnv = process.env, reads: GrowthReads = gitGrowthReads): { grown: string[]; judged: string } {
  const atBase = textAtBaseFrom(reads)(repo, BASELINE_FILE, env);
  const current = baselineIn(repo).files;
  if ("unreadable" in atBase) return { grown: grownFrom(current, FIRST_BASELINE, { repo }), judged: `against the first baseline only (${atBase.unreadable})` };
  const earlier = atBase.text === null ? FIRST_BASELINE : (JSON.parse(atBase.text) as BlockingBaseline).files;
  return { grown: grownFrom(current, earlier, { repo, renamed: reads.renamed(repo, atBase.ref) }), judged: "against the base" };
}

export const baselineText = (files: readonly string[]): string => JSON.stringify({ files, commands: {} });
