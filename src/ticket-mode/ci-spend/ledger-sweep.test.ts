// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the sweep over a queue in memory and a ledger file in a temporary directory
/** HEY-26: the board folds the settled runs it holds into the daily ledger, and keeps them after their tickets are cut from the queue. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { FEEDBACK_MS, startFeedbackSweeps } from "../server.ts";
import { ciDaysPath, loadLedger } from "./ledger.ts";
import { ciLedgerSweep } from "./ledger-sweep.ts";
import { GONE_TICKETS_MAX, recordRuns, runsOf } from "./store.ts";

const NOW = Date.parse("2026-10-29T12:00:00Z");

const run = (id: number): BranchCiRun => ({
  id, headSha: `sha-${id}`, createdAt: "2026-10-28T10:00:00Z", status: "completed",
  jobs: [{ labels: ["ubuntu-latest"], startedAt: "2026-10-28T10:00:00Z", completedAt: "2026-10-28T10:01:00Z" }],
});

const emptyQueue = (): Queue => ({ entries: [], max: 1 }) as unknown as Queue;

/** What a test works with: the ledger's path, a queue it may replace, the log's lines, and the sweep over them. */
type State = Readonly<{ path: string; hold: (queue: Queue) => void; said: string[]; sweep: () => void; queue: () => Queue }>;

/** Run `use` over a state directory of its own. */
function inState(use: (state: State) => void): void {
  const stateDir = mkdtempSync(join(tmpdir(), "ci-sweep-"));
  let queue = emptyQueue();
  const said: string[] = [];
  const path = ciDaysPath(stateDir);
  try {
    use({ path, said, queue: () => queue, hold: (next) => { queue = next; }, sweep: ciLedgerSweep({ path, queue: () => queue, now: () => NOW, say: (line) => said.push(line) }) });
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
}

test("a ticket leaving the queue does not lose its days: its runs are in the ledger after 51 departed tickets cut it from the queue", () => {
  inState(({ path, hold, sweep, queue }) => {
    hold(recordRuns(queue(), "HEY-1", [run(1)], NOW));
    sweep();
    for (let each = 2; each <= GONE_TICKETS_MAX + 2; each++) hold(recordRuns(queue(), `HEY-${each}`, [run(each)], NOW + each));
    assert.deepEqual(runsOf(queue(), "HEY-1"), [], "the queue no longer holds the first ticket");
    sweep();
    const day = loadLedger(path)!.days["2026-10-28"]!;
    assert.deepEqual([day.heads.includes("sha-1"), day.weighted], [true, GONE_TICKETS_MAX + 1], "the first ticket's minute, and the 50 the queue still holds");
  });
});

test("the first sweep records the day the ledger began, and a sweep that adds nothing writes nothing", () => {
  inState(({ path, hold, sweep, queue }) => {
    sweep();
    assert.deepEqual(loadLedger(path), { since: "2026-10-29", runs: {}, days: {} });
    hold(recordRuns(queue(), "HEY-1", [run(1)], NOW));
    sweep();
    writeFileSync(path, `${readFileSync(path, "utf8")}\n`);
    const written = readFileSync(path, "utf8");
    sweep();
    assert.equal(readFileSync(path, "utf8"), written);
  });
});

test("a ledger that cannot be read is left as it is, said once for each reason, and said again if it breaks again", () => {
  inState(({ path, hold, sweep, said, queue }) => {
    sweep();
    const good = readFileSync(path, "utf8");
    writeFileSync(path, "{}");
    hold(recordRuns(queue(), "HEY-1", [run(1)], NOW));
    sweep();
    sweep();
    assert.equal(readFileSync(path, "utf8"), "{}");
    assert.equal(said.length, 1);
    assert.match(said[0]!, /is not a CI ledger/);
    writeFileSync(path, good);
    sweep();
    writeFileSync(path, "{}");
    sweep();
    assert.equal(said.length, 2);
  });
});

test("the server schedules the sweep on the feedback cadence", () => {
  inState(({ path }) => {
    const scheduled: { run: () => void; ms: number }[] = [];
    const idle = () => undefined;
    const sweep = ciLedgerSweep({ path, queue: emptyQueue, now: () => NOW });
    startFeedbackSweeps({ watchFeedback: idle, releaseReviewers: idle, retargetStacked: idle, rebaseStacked: idle, reviewNewHeads: idle } as never, (run, ms) => scheduled.push({ run, ms }), { ciLedger: sweep });
    assert.equal(existsSync(path), false);
    scheduled.at(-1)!.run();
    assert.deepEqual([scheduled.at(-1)!.ms, existsSync(path)], [FEEDBACK_MS, true]);
  });
});
