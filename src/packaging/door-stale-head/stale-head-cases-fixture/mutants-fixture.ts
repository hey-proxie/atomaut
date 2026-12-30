/**
 * The mutants of the door that prove each case can fail, and the check that a mutant breaks its own cases and no other.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { DoorMutant } from "../../door/door-refuses-stale-head.types.ts";
import { CASES, DOOR, PROJECT_CONFIG, PROJECT_LIB } from "../stale-head-cases-fixture.ts";

const AT_DOOR = (name: string): string => Object.keys(CASES).find((k) => k.includes(name)) as string;

/** The stale-head check itself. */
export const STALE_HEAD_MUTANTS: DoorMutant[] = [
  { name: "the stale-head check never runs", from: "\nrefuse_stale_head\n", to: "\n:\n",
    breaks: [AT_DOOR("(b) the named sha is an earlier head"), AT_DOOR("diff will not read")] },
  { name: "any named sha other than the head is refused, whatever its patch", from: '[[ "$named_pid" != "$HEAD_PID" ]] || return 0', to: ":",
    breaks: [AT_DOOR("(c) the named sha")] },
  { name: "the head is refused as moved even when the verdict names it", from: 'same_commit "$named" "$PR_HEAD" && return 0', to: 'same_commit "$named" "$PR_HEAD" && exit 5',
    breaks: Object.keys(CASES).filter((k) => /\(a\)|\(d\) (a review headed|CONTROL|FALLBACK)|\(e\) GH_REPO unset: the review posts/.test(k)) },
  { name: "the named commit is compared only when it is spelt exactly as the head", from: 'local a="${1,,}" b="${2,,}"', to: 'local a="$1" b="$2"; [[ "$a" == "$b" ]] && return 0; return 1',
    breaks: [AT_DOOR("(a) the named sha equals the head")] },
];

/** Reading the commit a review or a verdict line names, and the repository. */
export const READING_MUTANTS: DoorMutant[] = [
  { name: "the second-review refusal reads commit_id, not the body", from: '((.body | split("\\n")[0] | capture("(^|[^A-Za-z0-9_])(at|of)\\\\s+`(?<sha>[0-9a-fA-F]{7,40})`")? | .sha) // .commit_id)', to: ".commit_id",
    breaks: [AT_DOOR("(d) a review headed at an old commit")] },
  { name: "a body that names no commit is read at nothing", from: "// .commit_id", to: '// ""',
    breaks: [AT_DOOR("(d) FALLBACK")] },
  { name: "a verdict line naming no commit is posted unchecked", from: '[[ -n "$named" ]] ||', to: "true ||",
    breaks: [AT_DOOR("naming no commit is malformed")] },
  { name: "GH_REPO unset falls back to the literal the door used to carry", from: 'REPO="${GH_REPO:-}"', to: 'REPO="${GH_REPO:-a11ign/a11ign}"',
    breaks: [AT_DOOR("(e) GH_REPO unset: the review posts"), AT_DOOR("(e) GH_REPO unset: a declaration")] },
];

/** A read that fails. */
export const UNREADABLE_MUTANTS: DoorMutant[] = [
  { name: "a named diff that will not read counts as unchanged", from: "|| { settle_unreadable_commit; return 0; }", to: "|| return 0",
    breaks: [AT_DOOR("diff will not read")] },
];

/**
 * Runs every mutant of one group against every case.
 *
 * @param mutants the mutations, each naming the cases it must break
 */
export function assertMutantsBreakTheirCases(mutants: DoorMutant[]): void {
  const source = readFileSync(DOOR, "utf8");
  const directory = temporaryDirectory("door-mutant-");
  linkDoorFixtures(directory);
  for (const mutant of mutants) assertMutantBreaksItsCases(directory, source, mutant);
}

/**
 * Links the declaration and the library beside a copy of the door, under `directory/reviewer`.
 *
 * @param directory the empty temporary directory the copy is made in
 */
function linkDoorFixtures(directory: string): void {
  mkdirSync(join(directory, "reviewer"));
  symlinkSync(PROJECT_CONFIG, join(directory, "project-config.ts"));
  symlinkSync(PROJECT_LIB, join(directory, "lib"));
}

/**
 * Writes the door with one mutation and checks that exactly the cases which guard that place fail.
 *
 * @param directory the directory holding the copy of the door
 * @param source the text of the real door
 * @param mutant the mutation and the case names it must break
 */
function assertMutantBreaksItsCases(directory: string, source: string, mutant: DoorMutant): void {
  const mutated = join(directory, "reviewer", "pr-review-verdict.sh");
  writeFileSync(mutated, source.replace(mutant.from, () => mutant.to));
  const failing = Object.entries(CASES).filter(([, run]) => {
    try { run(mutated); return false; } catch { return true; }
  }).map(([caseName]) => caseName).toSorted(compareCodeUnits);
  assert.deepEqual(failing, [...new Set(mutant.breaks)].toSorted(compareCodeUnits), `mutant "${mutant.name}"`);
}
