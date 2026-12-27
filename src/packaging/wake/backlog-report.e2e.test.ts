/** The tick's own entry point, run as a program with herdr stubbed on PATH: what it prints of the backlog. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { SETTLE_TEST_CLOCK_ENV } from "../../ticket-mode/seat-prompt/context-reset.ts";
import { handoffQueuePath } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { backlogOf, WAKE_ENTRY, STUB_MODE, herdrStub } from "./stand-ins-fixture.ts";
import type { TickOptions, TickRun } from "./backlog-report.types.ts";

/**
 * One real tick: the queue on disk, the gate's orders on stdin, and herdr stubbed on PATH.
 * @param given the tick's inputs
 * @param given.queued the handoffs written to the queue file before the tick
 * @param given.stdin the gate's orders, one JSON line each
 * @param given.herdrDown true when herdr cannot answer, and otherwise it reports the session as working
 */
function runTick({ queued, stdin = "", herdrDown = false }: TickOptions) {
  return runTickIn(temporaryDirectory("wake-tick-"), { queued, stdin, herdr: herdrDown ? null : "working" });
}

function runTickIn(directory: string, { queued, stdin, herdr }: TickRun) {
  const ledger = join(directory, "wake-ledger");
  const stub = join(directory, "herdr");
  writeFileSync(stub, herdrStub(herdr));
  chmodSync(stub, STUB_MODE);
  writeFileSync(handoffQueuePath(ledger), queued.map((h) => JSON.stringify(h)).join("\n") + "\n");
  return spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`], {
    input: stdin, encoding: "utf8",
    env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" },
  });
}

test("THE TICK PRINTS THE BACKLOG -- the entry point, not the two functions it calls", () => {
  const now = Date.now();
  const ages = [9.5, 8.5, 7.5];
  const queued = backlogOf("product-manager", ages.length, { now })
    .map((h, i) => ({ ...h, queuedAt: now - ages[i] * 3_600_000 }));
  const ran = runTick({ queued });

  assert.match(ran.stderr, /QUEUE BACKLOG product-manager: 3 authored order\(s\) waiting/,
    "THE ASSERTION THE BLOCKER ASKED FOR: deleting the tick's own `backlogReport(handoffBacklog(...))` "
    + "call leaves this line unprinted, and this test red -- where every unit test above stays green");
  assert.match(ran.stderr, /oldest 9\.5h/, "with the age that made this row worth filing");
  assert.match(ran.stderr, /3 over 2h/);
  assert.match(ran.stderr, /BETWEEN TASKS/, "and the stalled-inbox warning, because all three are stale");
  assert.match(ran.stderr, /DEFERRED .*"product-manager" is working/,
    "and the tick really did run to its end: the stub says the target is mid-turn, so the batch is "
    + "deferred and stays queued -- the backlog is reported BEFORE that and regardless of it");
  assert.equal(ran.status, 0, "a seat mid-turn is waiting its turn (#3029), not an order with nowhere to go");
});
