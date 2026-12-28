/**
 * The door's test harness for the second-review tests: a scenario runner that drives `pr-review-verdict.sh` against a `gh` stub that answers
 * from files, and the fixtures it answers with: real unified diffs, reviews, and the verdict lines the door reads.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { oncePerInput } from "../../lib/git/once-per-input.test.support.ts";
import { skipUnlessProgram } from "../../lib/test-runs/needs-program.ts";
import type { DiffSpec, DoorRunner, Review, ReviewFields, Scenario, SecondReviewRun } from "./index.types.ts";

export const NEEDS_JQ = skipUnlessProgram("jq", "the stand-in gh applies the door's --jq filters with it");

export const DOOR = fileURLToPath(new URL("../../../plugins/github/reviewer/pr-review-verdict.sh", import.meta.url));

export const EXIT_MALFORMED = 2;
export const EXIT_SECOND_REVIEW = 3;
export const EXIT_UNDETERMINED = 4;

/** The #3033 shape: the reviewed commit, then the same change after `main` was merged in, then different work. */
export const FIRST = "f3879426aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const AFTER_MERGE_OF_MAIN = "c7764afbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
export const NEW_WORK = "9d41e0cccccccccccccccccccccccccccccccccc";
/** A third commit whose patch equals FIRST's (another merge of `main`), for a refusal that follows the lifted one. */
export const NEW_WORK_EQUAL = "5a5a5adddddddddddddddddddddddddddddddddd";

/**
 * A real diff. `index` and the hunk's line numbers are what a merge of `main` moves; the patch is what it leaves.
 *
 * @param given the hunk, with the blob index it is drawn from
 * @param given.hunkStart the line the hunk starts on
 * @param given.index the blob index line, which a merge of `main` moves
 * @param given.added the lines added to the hunk
 */
export const diffOf = ({ hunkStart, index, added }: DiffSpec): string => [
    "diff --git a/src/x.mjs b/src/x.mjs",
    `index ${index} 100644`,
    "--- a/src/x.mjs",
    "+++ b/src/x.mjs",
    `@@ -${hunkStart},3 +${hunkStart},${3 + added.length} @@`,
    " one",
    ...added.map((line) => `+${line}`),
    " three",
    " four",
    "",
  ].join("\n");

export const DIFFS: Record<string, string> = {
  [FIRST]: diffOf({ hunkStart: 1, index: "1111111..2222222", added: ["two"] }),
  [AFTER_MERGE_OF_MAIN]: diffOf({ hunkStart: 41, index: "aaaaaaa..bbbbbbb", added: ["two"] }),
  [NEW_WORK]: diffOf({ hunkStart: 1, index: "1111111..3333333", added: ["two", "five"] }),
  [NEW_WORK_EQUAL]: diffOf({ hunkStart: 77, index: "ccccccc..ddddddd", added: ["two"] }),
};

/**
 * The verdict line, naming the commit it was written at: the door compares that sha with the head, so a fixture must name one.
 *
 * @param commit the commit the verdict is written at
 */
export const openerAt = (commit: string): string => `**Review of #7 at \`${commit.slice(0, 8)}\`, by reviewer-7: convinced (CI run 41)**`;

/** The account every door-posted review comes from, and so the one whose LATEST review GitHub reads for `reviewDecision`. */
export const BOT = "a11ign-bot";

/** A code owner's hand-written approval of one path (agent-org#66): a review, but not one that opens as a verdict. */
export const SCOPED_APPROVAL = "ceo, as code owner of `.github/`: **approved for the workflow change only**. I did not review `src/`.";

/**
 * A review the door could have posted, unless `body` says otherwise: its body opens with the verdict line.
 *
 * @param given the review's fields
 * @param given.commit the commit the review was written at
 * @param given.state the review state GitHub records, such as `APPROVED`
 * @param given.when the time the review was submitted
 * @param given.body the review's text, which by default opens with the verdict line
 */
export const reviewAt = ({ commit, state, when, body = `${openerAt(commit)}\n\nbody` }: ReviewFields): Review =>
  ({ commit, state, when, body });

/**
 * The door's `gh` calls that WRITE. Everything else it asks is a read.
 *
 * @param calls the `gh` calls the door made, one line each
 */
export const posted = (calls: string[]): string[] => calls.filter((c) => c.startsWith("pr review"));

const GH_STUB_ROUTES = `a="$*"; printf '%s\\n' "\${a//$'\\n'/ }" >> "$D/log"
jq_arg=""; prev=""
for x in "$@"; do [[ "$prev" == --jq ]] && jq_arg="$x"; prev="$x"; done
case "$a" in
  "pr review"*|*"--method POST"*) exit 0 ;;
  "api user"*) [[ ! -f "$D/fail-user" ]] || exit 1; jq -r "$jq_arg" "$D/user.json" ;;
  *"/check-runs"*) [[ ! -f "$D/fail-checks" ]] || exit 1
    sha="\${a#*commits/}"; sha="\${sha%%/*}"; f=("$D"/checks-"$sha"*); jq -r "$jq_arg" "\${f[0]}" ;;
  *"/compare/"*) [[ ! -f "$D/fail-compare" ]] || exit 1
    sha="\${a##*...}"; sha="\${sha%% *}"; f=("$D"/diff-"$sha"*); cat "\${f[0]}" ;;
  *"/pulls/7/reviews?"*"select("*) [[ ! -f "$D/fail-reviews" ]] || exit 1; jq -r "$jq_arg" "$D/reviews.json" ;;
  *"/pulls/7/reviews?"*) jq --rawfile b "$D/verdict.md" '. + [{html_url: "https://example/review/1", commit_id: "deadbeef", body: ($b | rtrimstr("\\n"))}]' \\
    "$D/reviews.json" | jq -r "$jq_arg" ;;
  *"/pulls/7 "*) jq -r "$jq_arg" "$D/pr.json" ;;
esac
`;

/**
 * Runs the door against a `gh` stub that answers from files: a read runs the door's own `--jq` over the API-shaped JSON, and the stub returns every row it is given, so the door's `select` is what drops one.
 * The stub resolves an abbreviated sha as `gh` does, and the door reads a refused commit at the short sha its body names, the head at the full one.
 *
 * @param scenario the scenario the door runs against
 */
export const runDoor: DoorRunner = oncePerInput(startDoor);

function startDoor(scenario: Scenario): SecondReviewRun {
  const directory = mkdtempSync(join(tmpdir(), "door-second-"));
  try {
    return runDoorAgainst(directory, scenario);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runDoorAgainst(directory: string, scenario: Scenario): SecondReviewRun {
  writeScenarioFiles(directory, scenario);
  writeFileSync(join(directory, "gh"), ghStub(directory), { mode: 0o755 });
  const environment = doorEnvironment(directory);
  const run = spawnSync("bash", [DOOR, "7", scenario.verdict ?? "convinced", join(directory, "verdict.md")], { env: environment, encoding: "utf8" });
  const log = join(directory, "log");
  const kept = join(directory, "refused-verdict.md");
  return { status: run.status, calls: existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [], stderr: run.stderr, kept: existsSync(kept) ? readFileSync(kept, "utf8") : null };
}

function doorEnvironment(directory: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env, PATH: `${directory}:${process.env.PATH}`, A11Y_REVIEWER_SESSION: "reviewer-7" };
  delete environment.GH_REPO;
  return environment;
}

function writeScenarioFiles(directory: string, scenario: Scenario): void {
  const opener = scenario.opener ?? openerAt(scenario.head);
  writeFileSync(join(directory, "verdict.md"), `${opener}\n\n${scenario.body ?? "body"}\n`);
  writeFileSync(join(directory, "pr.json"), JSON.stringify({ head: { sha: scenario.head }, base: { ref: "main" } }));
  writeFileSync(join(directory, "user.json"), JSON.stringify({ login: scenario.account ?? BOT }));
  writeReviewsFile(directory, scenario.reviews ?? []);
  for (const [sha, diff] of Object.entries(DIFFS)) writeFileSync(join(directory, `diff-${sha}`), diff);
  writeFailMarkers(directory, scenario);
  writeChecksFiles(directory, scenario);
}

function writeReviewsFile(directory: string, reviews: Review[]): void {
  writeFileSync(join(directory, "reviews.json"), JSON.stringify(reviews.map((r, i) => ({
    id: r.id ?? 1000 + i, submitted_at: r.when, state: r.state, commit_id: r.commit, html_url: `https://example/pull/7#review-${r.when}`, body: r.body, user: { login: r.user ?? BOT } }))));
}

function ghStub(directory: string): string {
  return `#!/usr/bin/env bash
D="${directory}"
${GH_STUB_ROUTES}`;
}

/**
 * The failure marker for the read `scenario.failing` names, so the door's stub refuses that read and answers the others.
 * @param directory the scenario's scratch directory
 * @param scenario the scenario the door runs against
 */
export function writeFailMarkers(directory: string, scenario: Scenario): void {
  if (scenario.failing === "reviews") writeFileSync(join(directory, "fail-reviews"), "");
  else if (scenario.failing === "compare") writeFileSync(join(directory, "fail-compare"), "");
  else if (scenario.failing === "checks") writeFileSync(join(directory, "fail-checks"), "");
  else if (scenario.failing === "user") writeFileSync(join(directory, "fail-user"), "");
}

/**
 * One checks file per diff sha: a passing run beside the failing ones, so the door's own `select(.conclusion == "failure")` is what picks them out.
 * @param directory the scenario's scratch directory
 * @param scenario the scenario whose `failedChecks` name the failing runs, by commit
 */
export function writeChecksFiles(directory: string, scenario: Scenario): void {
  for (const sha of Object.keys(DIFFS)) {
    const runs = [{ name: "lint", conclusion: "success" }, ...(scenario.failedChecks?.[sha] ?? []).map((name) => ({ name, conclusion: "failure" }))];
    writeFileSync(join(directory, `checks-${sha}`), JSON.stringify({ check_runs: runs }));
  }
}
