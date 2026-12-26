// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
/** The tick's own entry point, run as a program with herdr stubbed on PATH: what it prints of the backlog. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { handoffQueuePath } from "../../wake/seat-reset.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { backlogOf, WAKE_ENTRY, STUB_MODE, herdrStub } from "./stand-ins-fixture.ts";
import type { TickOptions } from "./backlog-report.types.ts";

/**
 * One real tick: the queue on disk, the gate's orders on stdin, and herdr stubbed on PATH.
 * @param given the tick's inputs
 * @param given.queued the handoffs written to the queue file before the tick
 * @param given.stdin the gate's orders, one JSON line each
 * @param given.herdr the status herdr reports for the one session, or null when herdr cannot answer
 */
function runTick({ queued, stdin = "", herdr = "working" as string | null }: TickOptions) {
  return runTickIn(temporaryDirectory("wake-tick-"), { queued, stdin, herdr });
}

function runTickIn(directory: string, { queued, stdin, herdr }: Required<TickOptions>) {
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

test("THE CONTROL: A REAL TICK OVER A QUIET QUEUE SAYS NOTHING ABOUT A BACKLOG", () => {
  const order = JSON.stringify({ session: "product-manager", causeKey: "row/1", prompt: "a row" });
  const ran = runTick({ queued: [], stdin: `${order}\n` });

  assert.doesNotMatch(ran.stderr, /QUEUE BACKLOG/, "nothing is waiting, so nothing is said");
  assert.match(ran.stderr, /DEFERRED row\/1/,
    "and the tick reached its delivery, so the silence above is a quiet queue rather than a tick that "
    + "stopped before the report");
});

test("A TICK THAT CANNOT REACH herdr STILL PRINTS THE BACKLOG -- the worst tick to be silent on", () => {
  const now = Date.now();
  const queued = backlogOf("product-manager", 2, { now, gap: 10 }).map((h) => ({ ...h, queuedAt: now - 3_600_000 }));
  const ran = runTick({ queued, herdr: null });

  assert.match(ran.stderr, /QUEUE BACKLOG product-manager: 2 authored order\(s\) waiting/);
  assert.match(ran.stderr, /CANNOT ASK: herdr did not answer/, "and the tick did take that exit");
  assert.equal(ran.status, 2, "CANNOT_ASK");
});
