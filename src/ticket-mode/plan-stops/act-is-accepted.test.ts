/** HEY-499: for each kind of stop, each call a `needs_attention` item's `act` names is one the board takes. */
import assert from "node:assert/strict";

import { testEach } from "../../lib/test-each.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Holds, Listed, Named, Stop } from "./act-is-accepted.test.types.ts";
import { KEY, PLAN, stoppedBoard } from "./stopped-board.test.support.ts";
import type { StoppedBoardOptions } from "./stopped-board.test.support.types.ts";

const URL = "https://github.com/a11ign/agent-org/pull/7";
const FINISHED: Partial<Entry> = { phase: "finished", finishedAt: 1 };
const PARKED: Partial<Entry> = { ...FINISHED, workspace: "w1", pane: "w1:p1" };
const ASKS: Partial<Entry> = { outcome: { kind: "needs-human", reason: "which?" } };
const NO_OUTCOME: Partial<Entry> = { outcome: { kind: "no-outcome" } };
const OPEN: Partial<Entry> = { pullStates: { [URL]: "open" }, outcome: { kind: "needs-human", reason: "which?" }, opened: [{ repo: "agent-org", url: URL }] };
const READY: Partial<Entry> = { outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] }, pullStates: { [URL]: "open" } };
const PARTIAL: Partial<Entry> = { pullStates: { [URL]: "merged" }, partial: "step 1 of 2. What remains is step 2", declared: "partial", trackerState: "started",
  opened: [{ repo: "agent-org", url: URL }], outcome: { kind: "needs-human", reason: "which?" } } as unknown as Partial<Entry>;
const RED: Partial<Entry> = { ...READY, pullHeads: { [URL]: { head: "bb", approved: false, red: ["suite"], pending: [] } } };
const CONFLICT: Partial<Entry> = { ...READY, pullHeads: { [URL]: { head: "aa", approved: false, conflict: { base: "main" } } } };
const STUCK: Partial<Entry> = { ...READY, pullHeads: { [URL]: { head: "cc", approved: true, review: "approved", unmergedSince: -10_000_000, red: [], pending: [] } } } as Partial<Entry>;

const run = (...parts: Partial<Entry>[]): StoppedBoardOptions => ({ over: Object.assign({ trackerState: "started" }, FINISHED, ...parts) });
const planRun = (...parts: Partial<Entry>[]): StoppedBoardOptions => run(PARKED, { plan: PLAN }, ...parts);
const withWorktree = (options: StoppedBoardOptions, status: readonly string[]): StoppedBoardOptions =>
  ({ over: { ...options.over, repos: ["agent-org"] }, repositories: ["agent-org"], worktree: { status } });

const STOPS: readonly Stop[] = [
  { name: "a planning run that asks, with no worktree", board: planRun(ASKS), calls: ["retry", "dismiss"] },
  { name: "a planning run that asks, with a clean worktree", board: withWorktree(planRun(ASKS), []), calls: ["close retry", "dismiss"] },
  { name: "a planning run that asks, with a changed worktree", board: withWorktree(planRun(ASKS), ["?? a"]), calls: ["close retry", "dismiss"] },
  { name: "a planning run with no outcome", board: planRun(NO_OUTCOME), calls: ["retry", "dismiss"] },
  { name: "a parked worker that asks", board: run(PARKED, ASKS), calls: ["close retry", "dismiss"] },
  { name: "a parked worker that asks, with a pull request open", board: run(PARKED, OPEN), calls: ["respond", "close retry"] },
  { name: "a closed worker that asks", board: run(ASKS), calls: ["retry", "dismiss"] },
  { name: "a closed worker that asks, with a pull request open", board: run(OPEN), calls: ["respond", "retry"] },
  { name: "a worker with no outcome", board: run(PARKED, NO_OUTCOME), calls: ["close retry", "dismiss"] },
  { name: "a wrong repository", board: run(PARKED, { outcome: { kind: "wrong-repo", where: "elsewhere" } }), calls: ["retry", "dismiss"] },
  { name: "a hand-back with a pull request open", board: run(READY, { handedBack: "lost push access" }), calls: ["respond"] },
  { name: "a partial merge with a step left, parked", board: run(PARKED, PARTIAL), calls: ["close retry", "dismiss"] },
  { name: "a partial merge with a step left, closed", board: run(PARTIAL), calls: ["queue", "dismiss"] },
  { name: "a partial merge with none left", board: run(PARTIAL, { partial: "step 2 of 2: the docs" }), calls: ["retry", "dismiss"] },
  { name: "a crashed run", board: run({ outcome: { kind: "crashed", reason: "boom" } }), kind: "crashed", calls: ["retry"] },
  { name: "a red pull request", board: run(RED), kind: "pull-red", calls: ["respond"] },
  { name: "a conflicting pull request", board: run(CONFLICT), kind: "pull-conflict", calls: ["respond"] },
  { name: "a red pull request on a run that was stopped", board: run(RED, { outcome: { kind: "stopped" }, opened: [{ repo: "agent-org", url: URL }] }), kind: "pull-red", calls: [] },
  { name: "a pull request that is not merging", board: run(STUCK), kind: "not-merging", calls: ["respond"] },
  { name: "a merge note", board: run(STUCK, { mergeNote: "Escalation access: a person decides" }), kind: "not-merging", calls: [] },
];

/** Make each call of `alternative` on a board of its own, set up as `board` says, and assert that the board takes it. */
async function assertTaken(board: StoppedBoardOptions, alternative: readonly Named[]): Promise<void> {
  const made = stoppedBoard(board);
  for (const { name, arguments_ } of alternative) {
    const answer = await made.tool(name, arguments_);
    assert.ok(answer.isError !== true && TAKEN[name](made.entry()), `${name}: ${answer.text}`);
  }
}

/** The calls `act` offers: each alternative, as the calls to make in order. PURE. */
function alternativesOf(act: string): Named[][] {
  const offered = act.replace(/^record the person's decision in the ticket's Decisions, then /, "");
  return offered.split(/;? or |; /).map((alternative) => alternative.matchAll(/(queue|respond|retry|close|dismiss)\(([^)]*)\)/g)
    .map(([, name, list]) => ({ name, arguments_: JSON.parse(`{${list.replaceAll(/(\w+):/g, '"$1":')}}`) as Record<string, unknown> })).toArray())
    .filter((calls) => calls.length > 0);
}

/** What the board holds once `name` was taken. */
const TAKEN: Readonly<Record<string, Holds>> = {
  queue: (entry) => entry?.phase === "queued",
  retry: (entry) => entry?.phase === "queued",
  respond: (entry) => entry?.phase === "queued",
  close: (entry) => entry !== undefined && entry.workspace === undefined,
  dismiss: (entry) => entry === undefined,
};

testEach("HEY-499: every call an act names is taken", STOPS, async ({ board, kind = "needs-you", calls }) => {
  const listed = await stoppedBoard(board).tool("needs_attention", { detail: true });
  const item = (JSON.parse(listed.text) as Listed).items.find((each) => each.key === KEY && each.kind === kind);
  assert.ok(item !== undefined, listed.text);
  const alternatives = alternativesOf(item.act);
  assert.deepEqual(alternatives.map((alternative) => alternative.map(({ name }) => name).join(" ")), calls, item.act);
  if (calls.length === 0) assert.match(item.act, /^no board action: /);
  for (const alternative of alternatives) await assertTaken(board, alternative);
});
