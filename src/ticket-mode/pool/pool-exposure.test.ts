import assert from "node:assert/strict";
import { test } from "node:test";

import type { ServeCheck } from "../../install/service.ts";
import type { RunResult } from "../../install/service/index.types.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
import { duringBoardStop, markBoardStopping, takingStopBack } from "./board-stop.ts";
import type { Release } from "./index.types.ts";
import type { BoardState } from "./pool-exposure.test.types.ts";
import { EXPOSURE_EVERY_MS, serveCheckBy } from "./pool-exposure.ts";
import type { AsyncBody } from "./pool-exposure.types.ts";
import { poolFixture } from "./pool-fixture.ts";
import { notingSignals } from "./serve-check-child/serve-check-child.ts";

const T0 = Date.UTC(2026, 9, 25, 16, 0, 0);

/** Asserts that a pass of a running board whose one `tailscale` call answers `result` says so, with no level stated. */
async function assertSaidAsAnError(result: RunResult): Promise<void> {
  const made = poolFixture({ keys: [] });
  const pool = made.restart({ serveCheck: serveCheckOver(result, { stopping: false }).check });
  assert.deepEqual(await logged(() => pool.tick()), [`ticket:serve: the ui (port 9443) serve is not in place and the board could not put it back: ${result.stderr}`]);
}

/**
 * The serve lines the board's log gets while `body` runs. The line about the host file is left out: the fixture's pool names one that is not there, which its first pass says once (HEY-705).
 * @param body the work whose log lines are collected
 */
async function logged(body: AsyncBody): Promise<string[]> {
  const lines: string[] = [];
  await writeCaptured(lines, body);
  return lines.filter((line) => line.startsWith("ticket:serve: ") && !line.includes("was not read for its clones"));
}

/**
 * Collects into `lines` what `body` writes to stderr, and gives stderr back when `body` ends.
 * @param lines the array the written lines are pushed onto
 * @param body the work whose stderr writes are collected
 */
async function writeCaptured(lines: string[], body: AsyncBody): Promise<void> {
  const restore = captureStderr(lines);
  try {
    await body();
  } finally {
    restore();
  }
}

/**
 * Replaces stderr's write so that each chunk is pushed onto `lines`, and returns the function that puts the original write back.
 * @param lines the array the written lines are pushed onto
 */
function captureStderr(lines: string[]): Release {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk).trimEnd()); return true; }) as typeof process.stderr.write;
  return () => {
    process.stderr.write = write;
  };
}

/**
 * A pool whose serve check answers what `answer` holds now, and counts the checks.
 * @param initial the serve checks the pool answers with at first
 */
function checked(initial: readonly ServeCheck[]) {
  let clock = T0;
  const made = poolFixture({ keys: [], now: () => clock });
  const held = { answer: initial, asked: 0, failure: null as Error | null };
  const pool = made.restart({ serveCheck: async () => { held.asked += 1; if (held.failure !== null) throw held.failure; return held.answer; } });
  return { made, held, pool, advance: async (ms: number) => { clock += ms; await pool.tick(); } };
}

const UI_BACK: ServeCheck = { service: "ui", state: "reapplied", port: 9443 };
const TERMINAL_BACK: ServeCheck = { service: "terminal", state: "reapplied", port: 9444 };

test("A11-279: the serves are checked in the instance's first pass, and a serve that was gone is said to be put back", async () => {
  const run = checked([UI_BACK, TERMINAL_BACK]);
  const lines = await logged(() => run.pool.tick());
  assert.equal(run.held.asked, 1, "checked at the first pass, with nothing else started");
  assert.deepEqual(lines, ["ticket:serve: the ui (port 9443) serve was gone, and the board put it back", "ticket:serve: the terminal (port 9444) serve was gone, and the board put it back"]);
});

test("A11-279: the serves are checked again every EXPOSURE_EVERY_MS and not on each tick, so a serve lost while the instance runs is put back", async () => {
  const run = checked([{ service: "ui", state: "present", port: 9443 }]);
  await run.pool.tick();
  await run.advance(EXPOSURE_EVERY_MS - 1);
  assert.equal(run.held.asked, 1, "a wake just after a check does not spawn tailscale again");
  run.held.answer = [UI_BACK];
  const lines = await logged(() => run.advance(1));
  assert.equal(run.held.asked, 2);
  assert.deepEqual(lines, ["ticket:serve: the ui (port 9443) serve was gone, and the board put it back"]);
});

test("A11-279: a port another entry holds and a serve that could not be made are said once each, with the reason, and the instance goes on", async () => {
  const foreign: ServeCheck = { service: "ui", state: "foreign", port: 9443, why: "port 9443 already serves http://127.0.0.1:9999 on the tailnet" };
  const refused: ServeCheck = { service: "terminal", state: "refused", port: 9444, why: "Tailscale is Stopped, not Running" };
  const run = checked([foreign, refused]);
  const first = await logged(() => run.pool.tick());
  assert.deepEqual(first, [
    "ticket:serve: the ui (port 9443) serve is held by another entry, which the board leaves alone: port 9443 already serves http://127.0.0.1:9999 on the tailnet",
    "ticket:serve: the terminal (port 9444) serve is not in place and the board could not put it back: Tailscale is Stopped, not Running",
  ]);
  assert.deepEqual(await logged(() => run.advance(EXPOSURE_EVERY_MS * 5)), [], "the same finding is not said again");
  run.held.answer = [{ service: "ui", state: "present", port: 9443 }, { service: "terminal", state: "present", port: 9444 }];
  await run.advance(EXPOSURE_EVERY_MS * 5);
  run.held.answer = [refused];
  const logLines = await logged(() => run.advance(EXPOSURE_EVERY_MS));
  assert.equal(logLines.length, 1, "a loss after the serve was back is said again");
});

test("A11-279: the last result is kept for the board, and a check that throws is said and tried again", async () => {
  const run = checked([UI_BACK]);
  run.held.failure = new Error("tailscale is not on PATH\nsecond line");
  const lines = await logged(() => run.pool.tick());
  assert.deepEqual(lines, ["ticket:serve: the serves could not be checked: tailscale is not on PATH"]);
  run.held.failure = null;
  await run.advance(EXPOSURE_EVERY_MS);
  assert.equal(run.held.asked, 2, "tried again at the next check");
});

test("A11-279: a pool made without a serve check checks nothing", async () => {
  const made = poolFixture({ keys: [] });
  assert.deepEqual(await logged(() => made.pool.tick()), []);
});

test("A11-279: after a check that could not read or serve a port, the next is five intervals later, so a tailscaled that does not answer is not waited for each time", async () => {
  const refused: ServeCheck = { service: "ui", state: "refused", port: 9443, why: "tailscale did not answer" };
  const run = checked([refused]);
  await run.pool.tick();
  await run.advance(EXPOSURE_EVERY_MS * 5 - 1);
  assert.equal(run.held.asked, 1, "not asked again before five intervals");
  await run.advance(1);
  assert.equal(run.held.asked, 2);
});

/** A serve check whose child makes one `tailscale` call that answers `result`, on a board that `stopping` says is stopping; `settled` counts the waits for the board's signal. */
function serveCheckOver(result: RunResult, { stopping }: BoardState) {
  const waits = { settled: 0 };
  const check = serveCheckBy({
    ask: async () => {
      const calls = notingSignals(() => result);
      const checks = [{ service: "ui", state: "refused", port: 9443, why: calls.run("tailscale", []).stderr }];
      return { status: 0, stdout: `${JSON.stringify({ checks, isCut: calls.wasCut() })}\n`, stderr: "" };
    },
    settle: async () => { waits.settled += 1; },
    isStopping: () => stopping,
  });
  return { check, waits };
}

/** A serve check whose child answers `result`, on a board that `stopping` says is stopping. */
const childAnswering = (result: ExecResult, { stopping }: BoardState) => serveCheckBy({ ask: async () => result, settle: async () => {}, isStopping: () => stopping });

const CUT: RunResult = { status: null, stdout: "", stderr: "stopped", signal: "SIGTERM" };
const ABSENT: RunResult = { status: null, stdout: "", stderr: "spawnSync tailscale ENOENT" };
const CHILD_ENDED: ExecResult = { status: null, stdout: "", stderr: "", signal: "SIGTERM" };

test("HEY-410: a serve check the board's stop cut off says nothing and keeps the last checks", async () => {
  const cut = serveCheckOver(CUT, { stopping: true });
  assert.equal(await cut.check(), null);
  assert.equal(cut.waits.settled, 1, "it waits for the board's signal to be taken before it asks");
  const made = poolFixture({ keys: [] });
  const pool = made.restart({ serveCheck: cut.check });
  assert.deepEqual(await logged(() => pool.tick()), []);
});

test("HEY-410: a serve check cut off while the board runs, and a missing tailscale, are still errors", async () => {
  for (const result of [CUT, ABSENT]) await assertSaidAsAnError(result);
  const absent = serveCheckOver(ABSENT, { stopping: true });
  await absent.check();
  assert.equal(absent.waits.settled, 0, "a call no signal ended costs no wait");
});

test("HEY-38: a child a signal ended says nothing on a stopping board, and is said to have failed on a running one", async () => {
  assert.equal(await childAnswering(CHILD_ENDED, { stopping: true })(), null);
  await assert.rejects(childAnswering(CHILD_ENDED, { stopping: false }), { message: "the serve check's child was ended by SIGTERM" });
});

test("HEY-38: a child that failed is said once in the log, and the last checks are kept", async () => {
  const made = poolFixture({ keys: [] });
  const pool = made.restart({ serveCheck: childAnswering({ status: 1, stdout: "", stderr: "cannot find module\nat x" }, { stopping: false }) });
  assert.deepEqual(await logged(() => pool.tick()), ["ticket:serve: the serves could not be checked: cannot find module"]);
});

test("HEY-410: a pass of a stopping board asks for no serve check", async () => {
  const run = checked([UI_BACK]);
  await duringBoardStop(() => run.pool.tick());
  assert.equal(run.held.asked, 0);
});

test("HEY-38: a board told to stop while a serve check is out runs no more of that pass's look after the host", async () => {
  const made = poolFixture({ keys: [] });
  const pool = made.restart({ serveCheck: async () => { markBoardStopping(); return [{ service: "ui", state: "refused", port: 9443, why: "no name" }]; } });
  await takingStopBack(() => logged(() => pool.tick()));
  assert.deepEqual(pool.hostAlerts(), [], "the alerts are settled after the check, so a pass that stopped raises none");
});
