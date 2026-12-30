/** Test support: what `gh` answers a sweep over ONE open lab pull request (#81) whose cross-repo leg fails on a test file the newest trunk run passed. */
import type { Said } from "../../../../src/lib/stand-ins/stand-in-programs.test.support.types.ts";
import { BODY, LAB, LAB81_LEG_LOG, LEG, PR_HEAD, PR_RUN, TRUNK_RUN } from "../../../../src/packaging/fixtures/cross-repository-red-world.ts";
import type { Lab81 } from "./cross-repository-red-refusal.test.support.types.ts";

const runsOf = (event: string) => (event === "push" ? [{ id: TRUNK_RUN, head_sha: "77283f6e", status: "completed", conclusion: "success",
  html_url: `https://github.com/${LAB}/actions/runs/${TRUNK_RUN}`, created_at: "2026-10-11T15:35:54Z", event: "push" }] : []);

const CHECK_RUNS = { total_count: 2, check_runs: [{ name: "gate", conclusion: "success" },
  { name: LEG, conclusion: "failure", details_url: `https://github.com/${LAB}/actions/runs/${PR_RUN}/job/114504845032` }] };

/** The reads of the pull request itself, by a piece of the arguments: its `body` and the `existingComment` it carries. */
const pullAnswers = ({ body = BODY, existingComment = "" }: Lab81): [string, string][] => [
  ["issue view 5078 ", '{"blockedBy":{"nodes":[],"totalCount":0}}\n'],
  ["timelineItems", '{"mergeQueueEntry":null,"timelineItems":{"nodes":[]}}\n'],
  ["api graphql", '[{"number":81,"isDraft":false,"merged":false,"autoMergeRequest":null,"mergeQueueEntry":null}]\n'],
  ["--json comments", JSON.stringify({ comments: [{ body: existingComment }] })],
  ["--json body", body],
  ["--json labels", "[]\n"],
  ["--json author", "worker-1\n"],
  ["--json headRefOid", `${PR_HEAD}\n`],
];

/** The reads of the runs: the head's check runs, the leg's log, and the trunk's runs and jobs. */
const RUN_ANSWERS: [string, string][] = [
  ["check-runs?per_page=100", JSON.stringify(CHECK_RUNS)],
  ["check-runs", "2\n"],
  ["event=push", JSON.stringify({ workflow_runs: runsOf("push") })],
  ["event=schedule", JSON.stringify({ workflow_runs: runsOf("schedule") })],
  [`actions/runs/${TRUNK_RUN}/jobs`, JSON.stringify({ jobs: [{ name: "gate", conclusion: "success" }, { name: LEG, conclusion: "success" }] })],
  [`run view ${PR_RUN} `, LAB81_LEG_LOG],
  [`run view ${TRUNK_RUN} `, ""],
];

/**
 * What `gh` says to `commandArguments`. A read of another issue is a 404, and anything not listed succeeds and prints nothing.
 * @param commandArguments the arguments of the call
 * @param world the pull request's body and comment
 */
export function ghSays(commandArguments: readonly string[], world: Lab81): Said {
  const asked = commandArguments.join(" ");
  const found = [...pullAnswers(world), ...RUN_ANSWERS].find(([piece]) => asked.includes(piece));
  if (found) return { stdout: found[1] };
  return asked.includes("issue view") ? { status: 1, stderr: "HTTP 404\n" } : {};
}

/**
 * What the sweep did, from the calls it made: whether it merged, and the comments it posted.
 * @param calls each call's arguments, joined by spaces
 */
export const actionsOf = (calls: string[]) => ({ merged: calls.some((c) => c.startsWith("pr merge")), commented: calls.filter((c) => c.startsWith("pr comment")) });
