/**
 * Split out of `src/packaging/queue-stalled.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: COMMITS_OF_16, EJECTED_16, FORCE_PUSHED_HEAD, FRESH_HEAD, GREEN_16, HEAD_COMMITTED_AT, LATER_CANCELLED, NEVER_QUEUED_16, OLD_HEAD, PR_1605_GATES, PR_1617_GATES, QUEUE_EVENTS_OF_16, SCRIPT, UNORDERED_PAIRS, added, commit, fakeGh, fakeHeadGit, removed, withoutRunIds.
 */
// @ts-check

import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

export const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../queue-stalled.ts");

export // Fake shas with an injected `runGit` (examinePr's third, optional argument), never real commit objects. The acceptance job's
// own `fetch-depth: 1` checkout is exactly ONE commit: a real, historical sha picked for its committer
// date (as this suite used to) is unreachable there even though it is present in any full clone, so it
// passed under a reviewer's or an author's own full checkout and failed in CI (#1814's own red run) the
// moment `headCommittedAt`'s `git log` came back empty and `examinePr` silently read the unfetched head as
// age zero. Injecting the date removes the dependency on checkout depth entirely.
const OLD_HEAD = "a".repeat(40); // fake sha -- see HEAD_COMMITTED_AT below for its committer date

export const FRESH_HEAD = "b".repeat(40);

export const FORCE_PUSHED_HEAD = "c".repeat(40);

export const HEAD_COMMITTED_AT = {
  [OLD_HEAD]: "2026-09-20T19:01:50Z",
  [FRESH_HEAD]: "2026-09-20T19:31:00Z",
  [FORCE_PUSHED_HEAD]: "2026-09-20T20:05:57Z",
};

export const fakeHeadGit = (args: string[]) => {
  const sha = args.at(-1);
  const date = sha === undefined ? undefined : HEAD_COMMITTED_AT[sha as keyof typeof HEAD_COMMITTED_AT];
  return date === undefined ? { status: 1, stdout: "" } : { status: 0, stdout: `${date}\n` };
};

export /**
 * #1617's two `gate` entries at head `84f684dd`, as `statusCheckRollup` returned them (GraphQL, read 2026-09-14 by
 * worker-tooling), in GitHub's order and with the fields `gh pr list --json statusCheckRollup` carries. The CANCELLED
 * run is the NEWER workflow run (34858134371) and "completed" at 14:49:32Z, before it started and before the older
 * run's gate (34858130620) succeeded at 14:51:42Z.
 */
const PR_1617_GATES = [
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", startedAt: "2026-09-14T14:49:33Z",
    completedAt: "2026-09-14T14:49:32Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34858134371/job/104022946741" },
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-14T14:51:37Z",
    completedAt: "2026-09-14T14:51:42Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34858130620/job/104023707501" },
];

export /**
 * #1605's pair at its merged head `8c1ebc44` (REST check-runs, read 2026-09-14), in the rollup's field shape: the
 * cancelled gate in the OLDER run 34855015256, the success in the LATER run 34855153052. Not blocked; merged.
 */
const PR_1605_GATES = [
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", startedAt: "2026-09-14T14:22:34Z",
    completedAt: "2026-09-14T14:22:33Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34855015256/job/104012833979" },
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-14T14:26:18Z",
    completedAt: "2026-09-14T14:26:21Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34855153052/job/104014192412" },
];

export /** The same entries with no run id -- what completion-time ordering alone sees. */
const withoutRunIds = (runs: { detailsUrl?: string }[]) => runs.map(({ detailsUrl, ...rest }) => {
  void detailsUrl; // dropped on purpose: what completion-time ordering alone sees
  return rest;
});

export /**
 * #1631's review: pairs that do NOT carry two distinct workflow run ids. In each, the CANCELLED gate is the newer one BY TIME
 * (it completes at 14:52:00Z, after the success at 14:51:42Z), which is the only order `newestRun` can fall back to.
 */
const LATER_CANCELLED = { ...PR_1617_GATES[0], completedAt: "2026-09-14T14:52:00Z" };

export const UNORDERED_PAIRS: Record<string, object[]> = {
  "both id-free": withoutRunIds([LATER_CANCELLED, PR_1617_GATES[1]]),
  "the newest without a run id, the success with one": [...withoutRunIds([LATER_CANCELLED]), PR_1617_GATES[1]],
  "the newest with a run id, the success without one": [LATER_CANCELLED, ...withoutRunIds([PR_1617_GATES[1]])],
  "one workflow run holding both (a re-run job)": [{ ...LATER_CANCELLED, detailsUrl: PR_1617_GATES[1].detailsUrl }, PR_1617_GATES[1]],
};

export const commit = (committedDate: string) => ({ __typename: "PullRequestCommit", commit: { committedDate } });

export const added = (createdAt: string) => ({ __typename: "AddedToMergeQueueEvent", createdAt });

export const removed = (createdAt: string, reason: string) => ({ __typename: "RemovedFromMergeQueueEvent", createdAt, reason });

export const COMMITS_OF_16 = ["10:54:07", "10:58:42", "11:14:57", "11:34:17", "11:39:15"].map((t) => commit(`2026-10-02T${t}Z`));

export const QUEUE_EVENTS_OF_16 = [
  added("2026-10-02T13:01:28Z"), removed("2026-10-02T13:03:59Z", "failed_checks"),
  added("2026-10-02T13:09:38Z"), removed("2026-10-02T13:15:05Z", "failed_checks"),
];

export /** `#16` as the API returned it, and the same pull request with its queue events deleted (the control). */
const EJECTED_16 = { mergeQueueEntry: null, timelineItems: { nodes: [...COMMITS_OF_16, ...QUEUE_EVENTS_OF_16] } };

export const NEVER_QUEUED_16 = { mergeQueueEntry: null, timelineItems: { nodes: [...COMMITS_OF_16] } };

export const GREEN_16 = { number: 16, isDraft: false, isCrossRepository: false, author: { login: "a11ign-ai-workers" }, headRefOid: "b7143468da00ec074d40d3c512c69c48b8606dea", mergeStateStatus: "CLEAN",
  reviewDecision: "APPROVED", statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
  labels: [{ name: "session:worker-16" }] };

export /**
 * The three reads an ejection costs. The merge_group runs and the failed run's log are the fake code host's (`runs: "throw"` refuses the runs); the timeline is the one read core still parses itself,
 * whose arguments the code host builds, so the returned `run` answers `timelines` for them.
 */
function fakeGh(timelines: Record<string, unknown>, { runs = "ok" }: { runs?: "ok" | "throw" } = {}) {
  const host = createFakeCodeHost();
  const { gate, ci } = host.rowsWorld;
  gate.mergeGroupRuns = runs === "throw" ? new Error("HTTP 403") : [
    { id: 37011501222, head_branch: "gh-readonly-queue/main/pr-16-474b45f", conclusion: "failure", created_at: "2026-10-02T13:12:50Z" },
    { id: 37011180948, head_branch: "gh-readonly-queue/main/pr-16-ccea9e5", conclusion: "failure", created_at: "2026-10-02T13:09:54Z" },
    { id: 37010289767, head_branch: "gh-readonly-queue/main/pr-16-474b45f", conclusion: "failure", created_at: "2026-10-02T13:16:00Z" },
    { id: 99, head_branch: "gh-readonly-queue/main/pr-17-aaa", conclusion: "failure", created_at: "2026-10-02T13:14:00Z" },
  ];
  ci.logs.set("37011501222", ["gate\tTest\t2026-10-02T13:14:00Z # Subtest: x",
    "gate\tTest\t2026-10-02T13:14:01Z not ok 301 - #2174: work-gate.ts loads in a tree with NO node_modules",
    "gate\tTest\t2026-10-02T13:14:02Z not ok 302 - the count of non-test files carrying the literal",
    "gate\tTest\t2026-10-02T13:14:03Z # fail 2"].join("\n"));
  substituteCodeHost(host);
  return (args: string[]) => {
    if (args[0] === "fake-ejection-query") return JSON.stringify(timelines[args[2]]);
    throw new Error(`no gh: ${args.join(" ")}`);
  };
}
