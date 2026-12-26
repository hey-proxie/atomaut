// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the gate runs as a process with a scratch HOME, and every program it starts is answered inside it; nothing here reaches the real one
/** The outcome clock in the gate's own process: what `outcome-clock.test.ts` shows from facts handed in, offered by the real entry. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { standInRecordedProject } from "./outcome-clock-project.test.support.ts";
import { runGate } from "./outcome-clock-gate.test.support.ts";

standInRecordedProject("outcome-clock-project-");

const { SIGNALS } = await import("../../org-health/thresholds.ts");

const MINUTE_MS = 60_000;
const BOT = { login: "a11ign-ai-workers" };
const iso = (ms: number) => new Date(ms).toISOString();

function assertHeldPrRaisedToCeo(directory: string): void {
  const ran = runGateOnHeldPr(directory);
  const offered = ran.orders.filter((o) => o.cause === "org-health" && o.subject === SIGNALS.OVERDUE);
  assert.equal(offered.length, 1, ran.stderr);
  assert.match(offered[0].prompt, /#149 \(PR, held-on-purpose, open 3 h, owner worker-149\)/);
  const calls = readFileSync(join(directory, "calls.log"), "utf8").split("\n").filter(Boolean);
  assert.equal(calls.some((c) => c.startsWith("api repos/") && c.includes("/commits/")), false, "the clock needs no head-commit read");
}

function runGateOnHeldPr(directory: string) {
  const now = Date.now();
  const pr = { number: 149, isDraft: false, statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }], headRefOid: "0123456789abcdef0123456789abcdef01234567",
    labels: [{ name: "session:worker-149" }, { name: "hold:ceo" }], reviews: [], createdAt: iso(now - 3 * 60 * MINUTE_MS), headRefName: "agent/x-149",
    comments: [{ createdAt: iso(now - MINUTE_MS), author: BOT }], author: BOT };
  return runGate(directory, { "prs.json": JSON.stringify([pr]) });
}

test("THE GATE AS A PROCESS raises #149's shape -- a HELD PR with a fresh comment -- to ceo from a stub `gh`, and makes NO call to read a head commit", () => {
  assertHeldPrRaisedToCeo(temporaryDirectory("outcome-clock-gate-"));
});
