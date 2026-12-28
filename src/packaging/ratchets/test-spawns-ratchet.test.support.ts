/** Test support: the test-spawn baseline, and what a change added to it, as the unit and end-to-end tests both judge it. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { gitGrowthReads } from "../blocking-calls/blocking-calls-growth-fixture.ts";
import type { GrowthOptions } from "../blocking-calls/blocking-calls-growth-fixture.types.ts";
import { entriesOf, grownEntries } from "../moved-entries/moved-entries-fixture.ts";
import { textAtBaseFrom } from "./shrinking-list-fixture.ts";
import type { BaselineFile, BaselineGrowth } from "./test-spawns-ratchet.types.ts";

export const BASELINE_FILE = "test-spawns.baseline.json";

export const filesIn = (text: string): string[] => (JSON.parse(text) as BaselineFile).files;

/**
 * The files the baseline of `repository` gained against its base, a moved file's new path not among them. A base with no baseline yet, or none to read, leaves only the first count to hold it.
 * @param repository the checkout whose change is judged
 * @param options the options of the judgement
 * @param options.environment the environment the base is resolved under
 * @param options.reads what answers for git
 */
export function growth(repository: string, { environment = process.env, reads = gitGrowthReads }: GrowthOptions = {}): BaselineGrowth {
  const atBase = textAtBaseFrom(reads)(repository, BASELINE_FILE, environment);
  if ("unreadable" in atBase) return { grown: [], judged: atBase.unreadable };
  if (atBase.text === null) return { grown: [], judged: "against the base, which has no list yet" };
  const currentText = readFileSync(join(repository, BASELINE_FILE), "utf8");
  const current = entriesOf(filesIn(currentText));
  const change = { earlier: entriesOf(filesIn(atBase.text)), current, repo: repository, renamed: reads.renamed(repository, atBase.ref) };
  return { grown: grownEntries(change), judged: "against the base" };
}
