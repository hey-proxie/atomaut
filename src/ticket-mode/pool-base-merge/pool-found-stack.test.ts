// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over a queue, and one read of a stub code host
/** HEY-44: the pure half of the finder of a stack the board holds no record of, and its one conservative answer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePullUrl } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isBaseOfAnother, logBaseOf, matchBases } from "./pool-found-stack.ts";
import type { RunPullSpec } from "./pool-found-stack.types.ts";

const BOTTOM = fakePullUrl("a11ign/agent-org", 1);
const NEXT = fakePullUrl("a11ign/agent-org", 2);
const BOTTOM_BRANCH = "a11-1-the-bottom-member";

/** A run of `key` on `branch` holding `pull`, in `agent-org` unless it names a repository. */
const run = (key: string, branch: string, pull: Readonly<RunPullSpec>): Entry => ({ ticket: { key, branch }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: pull.repo ?? "agent-org", url: pull.url }] } }) as unknown as Entry;

const next = run("A11-2", "a11-2-the-next-member", { url: NEXT });
const match = (below: Entry, branch = BOTTOM_BRANCH) => matchBases({ entries: [below, next] } as unknown as Queue, next, new Map([[NEXT, { branch }]]));

const event = (url: string, base: string | null) => ({ at: 1, kind: "base-merge", url, base, step: "behind" });

test("HEY-44: a base that is another run's branch is that run's stack", () => {
  assert.deepEqual(match(run("A11-1", BOTTOM_BRANCH, { url: BOTTOM })), { members: [{ url: NEXT, branch: BOTTOM_BRANCH, key: "A11-1", candidates: [BOTTOM] }], unplaced: [] });
});

test("HEY-44: a run on the same branch name in another repository, and the pull request itself, are not the member below", () => {
  const matched = match(run("A11-1", BOTTOM_BRANCH, { url: fakePullUrl("a11ign/plugin", 1), repo: "plugin" }));
  assert.deepEqual(matched.unplaced, [{ url: NEXT, branch: BOTTOM_BRANCH }]);
  assert.deepEqual(match(run("A11-1", "a11-1-elsewhere", { url: BOTTOM }), next.ticket.branch).unplaced, [{ url: NEXT, branch: next.ticket.branch }]);
});

test("HEY-44: the run's own other pull request is the member below one that merges into the run's ticket branch", () => {
  const prs = [BOTTOM, NEXT].map((url) => ({ repo: "agent-org", url }));
  const both = { ...next, outcome: { kind: "reviewed", prs } } as unknown as Entry;
  assert.deepEqual(matchBases({ entries: [both] } as unknown as Queue, both, new Map([[NEXT, { branch: both.ticket.branch }]])).members, [{ url: NEXT, branch: both.ticket.branch, key: "A11-2", candidates: [BOTTOM] }]);
});

test("HEY-44: a pull request given no base is in no stack", () => {
  assert.deepEqual(matchBases({ entries: [next] } as unknown as Queue, next, new Map()), { members: [], unplaced: [] });
});

test("HEY-44: the run log gives the newest base other than the default branch that a base-merge of the pull request names", () => {
  const queue = { entries: [], runLog: { "A11-2": [event(NEXT, "older"), event(NEXT, "newer"), event(NEXT, "main"), event(NEXT, null), event(BOTTOM, "another")] } } as unknown as Queue;
  assert.equal(logBaseOf(queue, "A11-2", { url: NEXT, defaultBranch: "main" }), "newer");
  assert.equal(logBaseOf(queue, "A11-9", { url: NEXT, defaultBranch: "main" }), undefined);
});

test("HEY-44: a pull request that cannot be read may be on the branch, so the member below it is not closed", async () => {
  const bottom = run("A11-1", BOTTOM_BRANCH, { url: BOTTOM });
  const context = (read: unknown) => ({ now: () => 0, store: { get: () => ({ entries: [bottom, next] }) }, codeHost: { readPullFeedback: async () => read }, restackSaid: new Set<string>() }) as unknown as PoolContext;
  assert.equal(await isBaseOfAnother(context(null), bottom, BOTTOM), true);
  assert.equal(await isBaseOfAnother(context({ state: "open", base: "main" }), bottom, BOTTOM), false);
  assert.equal(await isBaseOfAnother(context({ state: "open", base: BOTTOM_BRANCH }), bottom, BOTTOM), true);
});
