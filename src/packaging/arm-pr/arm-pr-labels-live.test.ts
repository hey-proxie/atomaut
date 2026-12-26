/**
 * #1140: THE ONE TEST THAT ASKS GITHUB WHICH `session:*` LABELS EXIST, MOVED OUT OF `arm-pr.test.ts`.
 *
 * `arm-pr.test.ts` declares `// no-token: gh`, and this test spawned `gh` by string inside it. #827's check read
 * only a call shape (`gh(`), so the declaration held while the file spawned the command it disclaimed; #1140 made
 * the check read a string spawn too, and that file's declaration then refused. The opt-in flag below kept the
 * acceptance job from spawning, but a static check cannot see a flag -- so the test lives here, UNDECLARED, and
 * the parser charges this file `token`, which is the truth about it.
 * The coverage test is opt-in, since a test that spawns gh whenever a token is present asks GitHub on every local run.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { LIVE_SESSIONS, RETIRED_SESSIONS, isLiveSession } from "../../pulls/arm-pr-program.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { GitHubLabel } from "./arm-pr-labels-live.types.ts";

/**
 * The finite lists are the only source here: a family label comes and goes with its process, so `every classified label exists` cannot hold of an unbounded set.
 */
const classifiedLabels = () => new Set([...LIVE_SESSIONS, ...RETIRED_SESSIONS].map((s) => `session:${s}`));
/**
 * A spare-family label is created by row-claim and no list names it, so it is classified by isLiveSession, the same reader arm-pr asks.
 * Its test pins the family on literals, since no family label exists on GitHub to ask.
 * @param labels the label names to check, each with its session: prefix
 */
const unclassifiedLabels = (labels: string[]) => labels
  .filter((label) => !classifiedLabels().has(label) && !isLiveSession(label.slice("session:".length))).toSorted(compareCodeUnits);

test("#2403: a generated family label is classified, a non-canonical spelling and a stranger are not", () => {
  assert.deepEqual(unclassifiedLabels(["session:worker-9", "session:worker-12", "session:worker-09",
    "session:worker-3", "session:mystery"]), ["session:mystery", "session:worker-09", "session:worker-3"]);
});

/**
 * The session labels GitHub has, or undefined when `gh` cannot be asked.
 */
const existingSessionLabels = (): string[] | undefined => {
  try {
    return JSON.parse(execFileSync("gh",
      ["label", "list", "--repo", "a11ign/a11ign", "--limit", "200", "--json", "name"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))
      .map((label: GitHubLabel) => label.name).filter((n: string) => n.startsWith("session:"));
  } catch {
    return undefined;
  }
};

test("#1000: every `session:*` label that EXISTS is classified -- asked of GitHub, skipped honestly", () => {
  if (process.env.A11Y_CHECK_SESSION_LABELS !== "1") {
    console.log("  NOT RUN: the label coverage check is opt-in -- `A11Y_CHECK_SESSION_LABELS=1 npx tsx "
      + "--test packages/lab/src/packaging/arm-pr-labels-live.test.ts` asks GitHub which `session:*` labels exist. The "
      + "disjointness test in arm-pr.test.ts ran; nothing here checked that the two lists COVER them.");
    return;
  }
  const labels = existingSessionLabels();
  if (labels === undefined) {
    console.log("  SKIPPED: `gh label list` could not be asked (no token here). NOT a pass -- the "
      + "disjointness test in arm-pr.test.ts still ran, but nothing checked that the two lists COVER the labels that "
      + "exist. Run this locally with a token before trusting the split.");
    return;
  }
  const classified = classifiedLabels();
  const unclassified = unclassifiedLabels(labels);
  assert.deepEqual(unclassified, [],
    `these \`session:*\` labels exist and are neither live nor retired: ${unclassified.join(", ")}. A new `
    + "session must be added to LIVE_SESSIONS in arm-pr.ts, or arm-pr will refuse every row it claims.");
  const missing = [...classified].filter((label) => !labels.includes(label)).toSorted(compareCodeUnits);
  assert.deepEqual(missing, [],
    `these are classified in arm-pr.ts and no longer exist as labels: ${missing.join(", ")}`);
});
