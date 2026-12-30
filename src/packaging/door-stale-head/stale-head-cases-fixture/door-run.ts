/**
 * One run of the door against a stand-in `gh` in a temporary directory: what the stand-in answers from, the environment the door gets, and what it left behind.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { DoorRun, DoorScenario, Review } from "../../door/door-refuses-stale-head.types.ts";
import { DIFFS, writeCheckout } from "../stale-head-fixture.ts";

/**
 * Runs the door once against a stub `gh` that answers from files in a temporary directory.
 * The stub resolves an abbreviated sha as `gh` does, since the door reads the commit a body names, which is 8 characters.
 * @param door the door script to run
 * @param scenario the head, the verdict's opener, the reviews and whether the compare read fails
 */
export function runDoor(door: string, scenario: DoorScenario): DoorRun {
  const directory = temporaryDirectory("door-stale-");
  writeStubFixtures(directory, scenario);
  return runStubbedDoor(directory, door, scenario);
}

/** The stand-in `gh`: it answers from the files beside itself and logs each call there. */
const STUB_GH = `#!/usr/bin/env bash
D="$(dirname "$0")"
a="$*"; printf '%s\\n' "\${a//$'\\n'/ }" >> "$D/log"
jq_arg=""; prev=""
for x in "$@"; do [[ "$prev" == --jq ]] && jq_arg="$x"; prev="$x"; done
case "$a" in
  "pr review"*|*"--method POST"*) exit 0 ;;
  *"/check-runs"*) echo '{"check_runs":[]}' | jq -r "$jq_arg" ;;
  *"/commits/"*) [[ ! -f "$D/fail-commit" ]] || { echo "gh: Server Error (HTTP 500)" >&2; exit 1; }
    sha="\${a##*/commits/}"; sha="\${sha%% *}"; f=("$D"/diff-"$sha"*)
    [[ -f "\${f[0]}" ]] || { echo "gh: No commit found for SHA: $sha (HTTP 422)" >&2; exit 1; } ;;
  *"/compare/"*) [[ ! -f "$D/fail-compare" ]] || exit 1
    sha="\${a##*...}"; sha="\${sha%% *}"; f=("$D"/diff-"$sha"*); cat "\${f[0]}" ;;
  *"/pulls/7/reviews?"*"select("*) jq -r "$jq_arg" "$D/reviews.json" ;;
  *"/pulls/7/reviews?"*) jq --rawfile b "$D/verdict.md" '. + [{html_url: "https://example/review/1", commit_id: "deadbeef", body: ($b | rtrimstr("\\n"))}]' \\
    "$D/reviews.json" | jq -r "$jq_arg" ;;
  *"/pulls/7 "*) jq -r "$jq_arg" "$D/pr.json" ;;
esac
`;

/**
 * Writes the verdict, the pull request, the reviews, the diffs and the stand-in `gh` into `directory`.
 *
 * @param directory the empty temporary directory the fixtures go in
 * @param scenario the head, the verdict's opener, the reviews and whether the compare read fails
 */
function writeStubFixtures(directory: string, scenario: DoorScenario): void {
  writeFileSync(join(directory, "verdict.md"), `${scenario.opener}\n\nbody\n`);
  writeFileSync(join(directory, "pr.json"), JSON.stringify({ head: { sha: scenario.head }, base: { ref: "main" } }));
  writeReviews(directory, scenario.reviews ?? []);
  for (const [sha, diff] of Object.entries(DIFFS)) writeFileSync(join(directory, `diff-${sha}`), diff);
  writeFaults(directory, scenario);
  writeFileSync(join(directory, "gh"), STUB_GH, { mode: 0o755 });
}

/**
 * Writes the reviews as the API lists them.
 *
 * @param directory the folder the fixtures go in
 * @param reviews the reviews the pull request already has
 */
function writeReviews(directory: string, reviews: Review[]): void {
  writeFileSync(join(directory, "reviews.json"), JSON.stringify(reviews.map((r) => ({
    submitted_at: r.when, state: r.state, commit_id: r.commit, html_url: `https://example/pull/7#review-${r.when}`, body: r.body }))));
}

/**
 * Lays what the scenario wants to go wrong, and the checkout the door runs in.
 *
 * @param directory the folder the fixtures go in
 * @param scenario which reads fail, whether the verdict is read-only and the checkout's commit
 */
function writeFaults(directory: string, scenario: DoorScenario): void {
  if (scenario.compareFails) writeFileSync(join(directory, "fail-compare"), "");
  if (scenario.commitReadFails) writeFileSync(join(directory, "fail-commit"), "");
  if (scenario.readOnlyVerdict) chmodSync(join(directory, "verdict.md"), 0o444);
  if (scenario.checkout !== undefined) writeCheckout(join(directory, "checkout"), typeof scenario.checkout === "string" ? scenario.checkout : null);
}

/**
 * Runs the door once against the stand-in `gh` written by `writeStubFixtures`, and reads back the calls it made.
 *
 * @param directory the directory holding the fixtures and the stand-in `gh`
 * @param door the door script to run
 * @param scenario where the door runs and what its environment adds
 * @param scenario.checkout the folder the door runs in; undefined leaves it the test's own
 * @param scenario.gitDirAt the commit of the checkout `GIT_DIR` names
 * @param scenario.bashCompat the `bash` compatibility level
 */
function runStubbedDoor(directory: string, door: string, scenario: DoorScenario): DoorRun {
  const cwd = scenario.checkout === undefined ? undefined : join(directory, "checkout");
  const run = spawnSync("bash", [door, "7", "convinced", join(directory, "verdict.md")], { cwd, env: doorEnvironment(directory, scenario), encoding: "utf8" });
  return { status: run.status, stderr: run.stderr, ...leftBehind(directory) };
}

/**
 * The environment the door runs in: the stand-in `gh` first on `PATH`, no `GH_REPO`, and what the scenario adds.
 *
 * @param directory the directory holding the stand-in `gh`
 * @param scenario what its environment adds
 * @param scenario.gitDirAt the commit of the checkout `GIT_DIR` names
 * @param scenario.bashCompat the `bash` compatibility level
 */
function doorEnvironment(directory: string, { gitDirAt, bashCompat }: DoorScenario): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env, PATH: `${directory}:${process.env.PATH}`, A11Y_REVIEWER_SESSION: "reviewer-7" };
  delete environment.GH_REPO;
  if (bashCompat !== undefined) environment.BASH_COMPAT = bashCompat;
  if (gitDirAt !== undefined) environment.GIT_DIR = otherCheckout(directory, gitDirAt);
  return environment;
}

function otherCheckout(directory: string, commit: string): string {
  writeCheckout(join(directory, "elsewhere"), commit);
  return join(directory, "elsewhere", ".git");
}

/**
 * The `gh` calls the door made, and the verdict file and the kept copy as it left them.
 *
 * @param directory the directory the door ran over
 */
function leftBehind(directory: string): Pick<DoorRun, "calls" | "verdictAfter" | "kept"> {
  const log = join(directory, "log");
  const kept = join(directory, "refused-verdict.md");
  return { calls: existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [],
    verdictAfter: readFileSync(join(directory, "verdict.md"), "utf8"), kept: existsSync(kept) ? readFileSync(kept, "utf8") : null };
}
