// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { handoffBacklog, backlogReport, waitedFor } from "../../wake/fyi-queue.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { forgetActivation } from "../../plugins/active.ts";
import { main } from "../../wake.ts";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { handoffQueuePath } from "../../wake/seat-reset.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Asked } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { backlogOf, WAKE_ENTRY } from "./stand-ins-fixture.ts";
import type { TickOptions } from "./backlog-report.types.ts";

afterEach(() => forgetActivation());

test("ONE DIALECT FOR A WAIT: minutes under the hour, hours above it", () => {
  assert.equal(waitedFor(40 * 60_000), "40 minute(s)");
  assert.equal(waitedFor(0), "0 minute(s)");
  assert.equal(waitedFor(-5), "0 minute(s)", "a clock that went backwards is not a negative wait");
  assert.equal(waitedFor(-2 * 3_600_000), "0 minute(s)",
    "and the magnitude that actually distinguishes the clamp: unclamped this reads -120 minute(s)");
  assert.equal(waitedFor(9.7 * 3_600_000), "9.7h", "the reading this row was filed on");
  assert.equal(waitedFor(60 * 60_000), "1.0h", "and the boundary belongs to hours");
});

test("THE BACKLOG IS A READING PER TARGET: count, oldest, and how many are stale", () => {
  const now = 10 * 60 * 60 * 1000;
  const got = handoffBacklog([...backlogOf("product-manager", 57, { now }),
    ...backlogOf("ceo", 1, { now, gap: 1 })], now);

  assert.equal(got.length, 2, "one row per target, never one per order");
  assert.deepEqual(got.map((b) => b.session), ["product-manager", "ceo"],
    "WORST FIRST: the session whose oldest order has waited longest is the one to look at, and a "
    + "name sort would put `ceo` first");
  assert.equal(got[0].waiting, 57);
  assert.equal(waitedFor(got[0].oldestMs), "9.5h", "57 orders 10 minutes apart");
  assert.equal(got[0].stale, 46, "and how many of them passed the two-hour line");
  assert.equal(got[1].waiting, 1);
  assert.equal(got[1].stale, 0, "a one-minute-old order is the ordinary case");
});

test("equal ages sort by NAME, so the same queue prints the same way twice", () => {
  const now = 1_000_000;
  const same = [{ id: "a", session: "zzz", prompt: "x", queuedAt: now - 5 },
    { id: "b", session: "aaa", prompt: "x", queuedAt: now - 5 }];
  assert.deepEqual(handoffBacklog(same, now).map((b) => b.session), ["aaa", "zzz"]);
  assert.deepEqual(handoffBacklog([...same].toReversed(), now).map((b) => b.session), ["aaa", "zzz"]);
});

test("THE TICK REPORTS THE COUNT AND THE OLDEST AGE -- the row's own Acceptance", () => {
  const now = 10 * 60 * 60 * 1000;
  const lines = backlogReport(handoffBacklog(backlogOf("product-manager", 57, { now }), now)).join("");

  assert.match(lines, /QUEUE BACKLOG product-manager: 57 authored order\(s\) waiting/,
    "the count, per session, in the tick's own output rather than in a cache file read by hand");
  assert.match(lines, /oldest 9\.5h/, "and how long the oldest has waited");
  assert.match(lines, /46 over 2h/);
  assert.match(lines, /BETWEEN TASKS/,
    "with the one thing a count does not say: delivery waits on a state the TARGET controls");
  assert.doesNotMatch(lines, /handoff\/product-manager\/0001/,
    "and not 57 lines of ids, which is the shape that said nothing");
});

test("THE CONTROL: A QUIET QUEUE REPORTS NOTHING", () => {
  assert.deepEqual(handoffBacklog([]), []);
  assert.deepEqual(backlogReport([]), []);
  assert.deepEqual(backlogReport(handoffBacklog([])), []);
});

test("a backlog with nothing stale is reported WITHOUT the stalled-inbox warning", () => {
  const now = 10 * 60 * 60 * 1000;
  const fresh = backlogReport(handoffBacklog(backlogOf("reviewer", 2, { now, gap: 1 }), now)).join("");
  assert.match(fresh, /QUEUE BACKLOG reviewer: 2 authored order\(s\) waiting/);
  assert.doesNotMatch(fresh, /over 2h/);
  assert.doesNotMatch(fresh, /BETWEEN TASKS/);
});

/**
 * herdr as `herdrStub` answers: one session in `status`, or refusing outright when `status` is null.
 * @param status the state herdr reports for the one session, or null to refuse outright
 */
const herdrSaying = (status: string | null) => ({ file, args }: Asked) => {
  if (file !== "herdr") return undefined;
  if (status === null) return { status: 1 };
  if (!args.join(" ").endsWith("workspace list")) return { stdout: "" };
  return { stdout: JSON.stringify({ result: { workspaces: [{ label: "product-manager", agent_status: status }] } }) };
};

/**
 * One tick of the entry point in this process: the queue on disk, the gate's orders as its stdin, herdr answered.
 * @param given the tick's inputs
 * @param given.queued the handoffs written to the queue file before the tick
 * @param given.stdin the gate's orders, one JSON line each
 * @param given.herdrDown true when herdr cannot answer, and otherwise it reports the session as working
 */
function runTick({ queued, stdin = "", herdrDown = false }: TickOptions) {
  const directory = temporaryDirectory("wake-tick-");
  const ledger = join(directory, "wake-ledger");
  writeFileSync(handoffQueuePath(ledger), queued.map((h) => JSON.stringify(h)).join("\n") + "\n");
  const entry = asProgram(pathToFileURL(WAKE_ENTRY), [`--ledger=${ledger}`], () => main(() => stdin));
  const environment = { HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), [SETTLE_TEST_CLOCK_ENV]: "0" };
  return answeringPrograms(herdrSaying(herdrDown ? null : "working"), () => inProcess(entry, environment));
}

test("THE CONTROL: A REAL TICK OVER A QUIET QUEUE SAYS NOTHING ABOUT A BACKLOG", async () => {
  const order = JSON.stringify({ session: "product-manager", causeKey: "row/1", prompt: "a row" });
  const ran = await runTick({ queued: [], stdin: `${order}\n` });

  assert.doesNotMatch(ran.stderr, /QUEUE BACKLOG/, "nothing is waiting, so nothing is said");
  assert.match(ran.stderr, /DEFERRED row\/1/,
    "and the tick reached its delivery, so the silence above is a quiet queue rather than a tick that "
    + "stopped before the report");
});

test("A TICK THAT CANNOT REACH herdr STILL PRINTS THE BACKLOG -- the worst tick to be silent on", async () => {
  const now = Date.now();
  const queued = backlogOf("product-manager", 2, { now, gap: 10 }).map((h) => ({ ...h, queuedAt: now - 3_600_000 }));
  const ran = await runTick({ queued, herdrDown: true });

  assert.match(ran.stderr, /QUEUE BACKLOG product-manager: 2 authored order\(s\) waiting/);
  assert.match(ran.stderr, /CANNOT ASK: herdr did not answer/, "and the tick did take that exit");
  assert.equal(ran.status, 2, "CANNOT_ASK");
});
