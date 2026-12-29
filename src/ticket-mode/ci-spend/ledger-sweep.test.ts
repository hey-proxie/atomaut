/** HEY-26: the board folds the settled runs it holds into the daily ledger, and keeps them after their tickets are cut from the queue. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { withoutOldHistory } from "../queue-store/history.ts";
import { FEEDBACK_MS, startFeedbackSweeps } from "../server.ts";
import { ciDaysPath, loadLedger } from "./ledger.ts";
import { ciLedgerSweep } from "./ledger-sweep.ts";
import type { ScheduledSweep, SweepUse } from "./ledger-sweep.types.ts";
import { GONE_TICKETS_MAX, recordRuns, runsOf } from "./store.ts";

const idle = () => undefined;
const DAY = 86_400_000;
const NOW = Date.parse("2026-10-29T12:00:00Z");

const run = (id: number): BranchCiRun => ({
  id, headSha: `sha-${id}`, createdAt: "2026-10-28T10:00:00Z", status: "completed",
  jobs: [{ labels: ["ubuntu-latest"], startedAt: "2026-10-28T10:00:00Z", completedAt: "2026-10-28T10:01:00Z" }],
});

const emptyQueue = (): Queue => ({ entries: [], max: 1 }) as unknown as Queue;

/** Run `use` over a state directory of its own. */
function inState(use: SweepUse): void {
  const stateDirectory = mkdtempSync(join(tmpdir(), "ci-sweep-"));
  let queue = emptyQueue();
  const said: string[] = [];
  const path = ciDaysPath(stateDirectory);
  try {
    use({ path, said, queue: () => queue, hold: (next) => { queue = next; }, sweep: ciLedgerSweep({ path, queue: () => queue, now: () => NOW, say: (line) => { said.push(line); } }) });
  } finally {
    rmSync(stateDirectory, { recursive: true, force: true });
  }
}

test("a ticket leaving the queue does not lose its days: its runs are in the ledger after 51 departed tickets cut it from the queue", () => {
  inState(({ path, hold, sweep, queue }) => {
    hold(recordRuns(queue(), "HEY-1", { read: [run(1)], now: NOW }));
    sweep();
    for (let each = 2; each <= GONE_TICKETS_MAX + 2; each++) hold(recordRuns(queue(), `HEY-${each}`, { read: [run(each)], now: NOW + each }));
    assert.deepEqual(runsOf(queue(), "HEY-1"), [], "the queue no longer holds the first ticket");
    sweep();
    const day = present(loadLedger(path), "the ledger loaded from the path").days["2026-10-28"];
    assert.deepEqual([day.heads.includes("sha-1"), day.weighted], [true, GONE_TICKETS_MAX + 1], "the first ticket's minute, and the 50 the queue still holds");
  });
});

/** Run 1 run again: its second attempt, holding the jobs of both, the new one a minute long and an hour later. */
const rerun = (): BranchCiRun => ({ ...run(1), attempt: 2, jobs: [...run(1).jobs, { labels: ["ubuntu-latest"], startedAt: "2026-10-28T11:00:00Z", completedAt: "2026-10-28T11:01:00Z" }] });

test("a re-run reaches the saved file", () => {
  inState(({ path, hold, sweep, queue }) => {
    hold(recordRuns(queue(), "HEY-1", { read: [run(1)], now: NOW }));
    sweep();
    hold(recordRuns(queue(), "HEY-1", { read: [rerun()], now: NOW }));
    sweep();
    assert.equal(present(loadLedger(path), "the ledger loaded from the path").days["2026-10-28"].minutes, 2);
  });
});

test("a re-run of a run whose jobs were moved into its ticket's total is counted once too", () => {
  inState(({ path, hold, sweep, queue }) => {
    hold(recordRuns(queue(), "HEY-1", { read: [run(1)], now: NOW }));
    sweep();
    const sweptLedger = present(loadLedger(path), "the ledger loaded from the path");
    hold(withoutOldHistory(queue(), sweptLedger, NOW + DAY));
    assert.deepEqual(runsOf(queue(), "HEY-1"), [], "the run's jobs are in the total");
    hold(recordRuns(queue(), "HEY-1", { read: [rerun()], now: NOW }));
    sweep();
    assert.equal(present(loadLedger(path), "the ledger loaded from the path").days["2026-10-28"].minutes, 2);
  });
});

test("a job still running when its run's jobs were moved into the total is counted once, with its minutes", () => {
  inState(({ path, hold, sweep, queue }) => {
    const running = { ...rerun().jobs[1], completedAt: null };
    hold(recordRuns(queue(), "HEY-1", { read: [{ ...run(1), jobs: [...run(1).jobs, running] }], now: NOW }));
    sweep();
    const ledgerBeforeRerun = present(loadLedger(path), "the ledger loaded from the path");
    hold(withoutOldHistory(queue(), ledgerBeforeRerun, NOW + DAY));
    hold(recordRuns(queue(), "HEY-1", { read: [rerun()], now: NOW }));
    sweep();
    const ledgerAfterRerun = present(loadLedger(path), "the ledger loaded from the path");
    hold(withoutOldHistory(queue(), ledgerAfterRerun, NOW + DAY));
    const { jobs, weighted } = present(present(queue().ciSpend, "the CI spend record of the queue")["HEY-1"].total, "the CI spend total of HEY-1").ticket;
    assert.deepEqual([jobs, weighted, present(loadLedger(path), "the ledger loaded from the path").days["2026-10-28"].minutes], [2, 2, 2]);
  });
});

test("the first sweep records the day the ledger began, and a sweep that adds nothing writes nothing", () => {
  inState(({ path, hold, sweep, queue }) => {
    sweep();
    assert.deepEqual(loadLedger(path), { since: "2026-10-29", runs: {}, days: {} });
    hold(recordRuns(queue(), "HEY-1", { read: [run(1)], now: NOW }));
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
    hold(recordRuns(queue(), "HEY-1", { read: [run(1)], now: NOW }));
    sweep();
    sweep();
    assert.equal(readFileSync(path, "utf8"), "{}");
    assert.equal(said.length, 1);
    assert.match(said[0], /is not a CI ledger/);
    writeFileSync(path, good);
    sweep();
    writeFileSync(path, "{}");
    sweep();
    assert.equal(said.length, 2);
  });
});

test("the server schedules the sweep on the feedback cadence", () => {
  inState(({ path }) => {
    const scheduled: ScheduledSweep[] = [];
    const sweep = ciLedgerSweep({ path, queue: emptyQueue, now: () => NOW });
    startFeedbackSweeps({ watchFeedback: idle, releaseReviewers: idle, retargetStacked: idle, rebaseStacked: idle, reviewNewHeads: idle } as never, (run, ms) => { scheduled.push({ run, ms }); }, { ciLedger: sweep });
    assert.equal(existsSync(path), false);
    present(scheduled.at(-1), "the last scheduled sweep").run();
    assert.deepEqual([present(scheduled.at(-1), "the last scheduled sweep").ms, existsSync(path)], [FEEDBACK_MS, true]);
  });
});
