/** Test support: the spawn-limit list, and what a change added to it, as the unit and end-to-end tests both judge it. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { SpawnList } from "../../test-host/test-spawn-limit.ts";
import { SPAWN_LIST_FILE } from "../../test-host/test-spawn-limit.ts";
import { gitGrowthReads } from "../blocking-calls/blocking-calls-growth-fixture.ts";
import type { GrowthOptions } from "../blocking-calls/blocking-calls-growth-fixture.types.ts";
import { grownEntries } from "../moved-entries/moved-entries-fixture.ts";
import { textAtBaseFrom } from "./shrinking-list-fixture.ts";
import type { GrownSinceArguments, GrowthJudgement, Limits, LimitsFile } from "./spawn-limits-ratchet.types.ts";

/** The size of the first list, in files and in programs: the most it may hold wherever no base can be read. Lower both when the list has shrunk a long way. */
export const FIRST = { files: 149, programs: 23_968, waits: 5 };

const limitsIn = (text: string): Limits => (JSON.parse(text) as LimitsFile).files;
export const listedIn = (root: string): Limits => limitsIn(readFileSync(join(root, SPAWN_LIST_FILE), "utf8"));

/**
 * What the list of `repo` allows that its base did not, a moved file's new path not among them. A base with no list yet, or none to read, leaves only the first size to hold it.
 * @param repository the checkout whose change is judged
 * @param options the options of the judgement
 * @param options.environment the environment the base is resolved under
 * @param options.reads what answers for git
 */
export function growth(repository: string, { environment = process.env, reads = gitGrowthReads }: GrowthOptions = {}): GrowthJudgement {
  const atBase = textAtBaseFrom(reads)(repository, SPAWN_LIST_FILE, environment);
  if ("unreadable" in atBase) return { grown: [], judged: atBase.unreadable };
  if (atBase.text === null) return { grown: [], judged: "against the base, which has no list yet" };
  const current = JSON.parse(readFileSync(join(repository, SPAWN_LIST_FILE), "utf8")) as SpawnList;
  return { grown: grownSince({ base: JSON.parse(atBase.text) as SpawnList, current, repo: repository, renamed: reads.renamed(repository, atBase.ref) }), judged: "against the base" };
}

/**
 * What `current` allows that `base` did not, over both keys together, so that an entry may go from `files` to `light`. A base with no `light` yet is the one that brings the key in: only `files` is held against it.
 * @param change the list at the base and now, and what moved
 * @param change.base the list at the base
 * @param change.current the list now
 */
export function grownSince({ base, current, ...moved }: GrownSinceArguments): string[] {
  const held = base.light === undefined ? current.files : { ...current.files, ...current.light };
  return grownEntries({ ...moved, earlier: { ...base.files, ...base.light }, current: held });
}
