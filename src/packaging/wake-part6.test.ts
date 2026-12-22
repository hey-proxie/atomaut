/**
 * Split out of `src/packaging/wake.test.ts` (part 6) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliveryCounts, RESET } from "../wake/seat-reset.ts";
import { readLedger } from "../wake/session-endings.ts";
import { CLEAR_SETTLE_MS } from "../wake/fyi-queue.ts";
import { SETTLE_TEST_CLOCK_ENV, settleWaitMs } from "../wake/fyi-delivery-and-limits.ts";
import { queueHandoff, HANDOFF_QUEUE_FILE } from "../wake/seat-reset.ts";
import { engineerEligibility } from "../wake/exit-and-limits.ts";
import { ledgerKeyOf } from "../wake/seat-reset.ts";
import { ledgerLine } from "../wake/session-endings.ts";
import { UNKNOWN_SESSION_MS } from "../wake/session-endings.ts";
import { forgetActivation } from "../plugins/active.ts";

import {
  HOST_DIR, ROW_ORDER, UNKNOWN_NOW, UNKNOWN_PROMPT, agents, deliver, forge, holdsRowInBuild,
  namesTheClock, recordingHerdr, runPoolTick, unknownTick,
} from "./wake.test.support.ts";
import type { UnknownSeat } from "./wake.test.support.ts";

afterEach(() => forgetActivation());

test("#2226 (5): the recipient rides AFTER the key, so no reader counts it as a different cause", () => {
  const now = Date.now();
  const key = "engineers/ready-row-unclaimed/2155";
  assert.equal(ledgerLine(now, key, "worker-judge"), `${now}\t${key}\tworker-judge\n`);
  assert.equal(ledgerLine(now, key), `${now}\t${key}\n`, "the line older readers wrote is unchanged");
  assert.equal(ledgerKeyOf(`${key}\tworker-judge`), key);
  assert.equal(ledgerKeyOf(`${RESET}\t${key}`), `${RESET}\t${key}`, "a RESET marker keeps its own shape");
  const raw = [ledgerLine(now - 3000, key, "worker-judge"), ledgerLine(now - 2000, key, "worker-tooling"),
    ledgerLine(now - 1000, "other/key")].join("");
  assert.deepEqual([...readLedger("x", () => raw)].sort(), [key, "other/key"],
    "two recipients of ONE cause are one cause: the dedupe must not change");
  assert.equal(deliveryCounts("x", () => raw).get(key), 2, "and the breaker counts them together");
  const reset = raw + `${now}\t${RESET}\t${key}\n` + ledgerLine(now, key, "worker-judge");
  assert.equal(deliveryCounts("x", () => reset).get(key), 1, "a RESET still ends the run when lines carry recipients");
});

test("#2226: `deliver` handed the DEFAULT eligibility refuses the engineer that holds a row in build, says why, and records nothing", () => {
  holdsRowInBuild();
  const herdr = recordingHerdr();
  const recorded: string[] = [];
  const got = deliver([{ ...ROW_ORDER, session: "engineers" }], agents({ "worker-judge": "idle" }), ["worker-judge"],
    { run: herdr.run, record: (key) => recorded.push(key), ineligibleReason: engineerEligibility({ warn: () => {} }), claimable: () => "held" });
  assert.match(got.refused.join("\n"), /engineers\/ready-row-unclaimed\/2131: no engineer is idle and allowed to claim \(worker-judge=holds #1926 in build\)/,
    `the refusal must carry B2's verdict; got ${JSON.stringify(got.refused)}`);
  assert.deepEqual(got.sent, []);
  assert.deepEqual(herdr.said("agent prompt"), [], "no order reaches a session that will refuse it");
  assert.deepEqual(recorded, [], "and nothing was recorded as delivered, so the next tick re-offers it");
});

test("#2226: the same default eligibility OFFERS the order to an engineer that holds nothing", () => {
  forge();
  const herdr = recordingHerdr();
  const got = deliver([{ ...ROW_ORDER, session: "engineers" }], agents({ "worker-judge": "idle" }), ["worker-judge"],
    { run: herdr.run, ineligibleReason: engineerEligibility({ warn: () => {} }) });
  assert.deepEqual(got.sent, ["worker-judge <- engineers/ready-row-unclaimed/2131"], "positive control: the verdict above is the held row's, not a refusal of everything");
});

test("#2226 (4): THE TICK with a `gh` that cannot answer still offers the order", () => {
  const { ran, written } = runPoolTick();
  assert.match(ran.stderr, /could not read the rows "worker-judge" holds/);
  assert.match(ran.stdout, /WOKE worker-judge <- engineers\/ready-row-unclaimed\/2131/,
    "fail OPEN: an API outage must not stop the engineers being woken");
  assert.match(written, /^\d+\tengineers\/ready-row-unclaimed\/2131\tworker-judge\n$/,
    "and the ledger line NAMES THE RECIPIENT, which the causeKey alone never could");
});

test("#2324: THE TICK with the drain in force (no ledger line) refuses a standing engineer, and says it is drained", () => {
  const { ran, written } = runPoolTick({ cycles: null, drainedRoster: true });
  assert.match(ran.stderr, /UNDELIVERED engineers\/ready-row-unclaimed\/2131: no engineer is idle and allowed to claim \(worker-judge=drained \(#2324\)\)/,
    `main must hand the router the drain; got ${ran.stderr}`);
  assert.equal(ran.status, 1);
  assert.equal(written, "", "the row stays offered");
});

test("#3769 (1): the settle waits what it always did unless a test clock is set -- and the clock can only SHORTEN it", () => {
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, {}), CLEAR_SETTLE_MS, "no variable: the real five seconds");
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "0" }), 0);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "250" }), 250);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "60000" }), CLEAR_SETTLE_MS, "a stray large value never slows the tick");
  for (const typo of ["", "fast", "-1", "1.5", "5s", " 0"]) {
    assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: typo }), CLEAR_SETTLE_MS, `"${typo}" is ignored, so a typo waits the real time`);
  }
});

test("#3769 (2): in a PROCESS, the clock reaches the real blocking sleep: `clearContext` with no injected sleep returns at once", () => {
  const wake = fileURLToPath(new URL("../wake/fyi-queue.ts", import.meta.url));
  const probe = `import(${JSON.stringify(wake)}).then(({ clearContext, CLEAR_SETTLE_MS }) => {`
    + " const at = Date.now(); const refused = clearContext(() => '', 'probe');"
    + " console.log(JSON.stringify({ refused, ms: Date.now() - at, real: CLEAR_SETTLE_MS })); });";
  const ran = spawnSync(process.execPath, ["-e", probe], { encoding: "utf8", env: { ...process.env, [SETTLE_TEST_CLOCK_ENV]: "0" } });
  const { refused, ms, real } = JSON.parse(ran.stdout);
  assert.equal(refused, null, `the command landed; got ${ran.stderr}`);
  assert.ok(ms < real / 2, `with the clock at 0 the settle took ${ms} ms against a real ${real}`);
});

test("#3769 (3): nothing under the host's unit files sets the test clock (the positive control is the scan itself)", () => {
  const files = readdirSync(HOST_DIR, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  assert.ok(files.some((name) => name === "work-tick.service.in"), `the scan must reach the tick's unit; it read ${files.join(", ")}`);
  assert.ok(namesTheClock(`Environment=${SETTLE_TEST_CLOCK_ENV}=0`), "the marker recognises a unit that DID set it");
  const offenders = files.filter((name) => namesTheClock(readFileSync(join(HOST_DIR, name), "utf8")));
  assert.deepEqual(offenders, [], "a unit that sets the test clock would make the production tick settle in no time");
});

test("an order for a session the org does not know is dropped at the bound, with one line naming it and a comment on the row it carried", () => {
  const dir = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    const queuePath = join(dir, HANDOFF_QUEUE_FILE);
    const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
    const world = forge(1325);
    const first = unknownTick(queuePath, [], UNKNOWN_NOW);
    assert.deepEqual(first.kept.map((h) => h.id), [order.id], "the first tick that sees the session unknown starts its clock and keeps the order");
    assert.deepEqual(first.lines, []);
    const inside = unknownTick(queuePath, [], UNKNOWN_NOW + UNKNOWN_SESSION_MS - 1);
    assert.deepEqual(inside.kept.map((h) => h.id), [order.id], "one millisecond inside the bound the order is still waiting");
    const atBound = unknownTick(queuePath, [], UNKNOWN_NOW + UNKNOWN_SESSION_MS);
    assert.deepEqual(atBound.kept, [], "at the bound the order leaves the queue");
    assert.equal(atBound.lines.length, 1, `one line for the drop; got ${JSON.stringify(atBound.lines)}`);
    const [line] = atBound.lines;
    assert.ok(line.startsWith(`DROPPED ${order.id}: "worker-agent-org-1325"`), line);
    assert.ok(line.includes("carrying #1325"), `the line names the row the order carried: ${line}`);
    assert.equal(line.trimEnd().includes("\n"), false, "the drop is ONE line");
    const told = world.rows.get(1325)?.comments ?? [];
    assert.equal(told.length, 1, "the row it carried is told once");
    assert.ok(told[0].body.includes(`Order ${order.id} was written for "worker-agent-org-1325"`), `and the comment says which order was dropped: ${told[0].body}`);
    const records = readFileSync(queuePath, "utf8").trim().split("\n").map((raw) => JSON.parse(raw));
    const record = records[records.length - 1];
    assert.equal(record.dropped, order.id, "the drop is a record, not a delivery");
    assert.equal(record.prompt, UNKNOWN_PROMPT, "the record carries the text, so the drop loses none");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an order for a WORKING session is not dropped, however long it waits, and neither is one whose account is paused", () => {
  const dir = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    const queuePath = join(dir, HANDOFF_QUEUE_FILE);
    const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
    const world = forge(1325);
    const working: UnknownSeat[] = [{ label: "worker-agent-org-1325", status: "working" }];
    // The first tick is the one that would START the clock if the session were unknown, so the bound is measured past it: a check on one tick alone proves nothing.
    unknownTick(queuePath, working, UNKNOWN_NOW);
    const busy = unknownTick(queuePath, working, UNKNOWN_NOW + 3 * UNKNOWN_SESSION_MS);
    assert.deepEqual(busy.kept.map((h) => h.id), [order.id], "a working session's order is kept, however long past the bound");
    assert.deepEqual(busy.lines, []);
    const late = UNKNOWN_NOW + 6 * UNKNOWN_SESSION_MS;
    unknownTick(queuePath, [], late);
    const paused = unknownTick(queuePath, [], late + UNKNOWN_SESSION_MS, { paused: true });
    assert.deepEqual(paused.kept.map((h) => h.id), [order.id], "an account paused by the limit keeps every order, even one unknown past the bound");
    assert.deepEqual(world.rows.get(1325)?.comments, [], "nothing is said on a row about an order that is kept");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session that comes back starts the bound again: the clock is cleared while it is known", () => {
  const dir = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    const queuePath = join(dir, HANDOFF_QUEUE_FILE);
    const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
    const world = forge(1325);
    unknownTick(queuePath, [], UNKNOWN_NOW);
    unknownTick(queuePath, [{ label: "worker-agent-org-1325", status: "idle" }], UNKNOWN_NOW + UNKNOWN_SESSION_MS / 2);
    const again = unknownTick(queuePath, [], UNKNOWN_NOW + UNKNOWN_SESSION_MS);
    assert.deepEqual(again.kept.map((h) => h.id), [order.id], "unknown again at the old bound is a NEW clock, not a drop");
    assert.deepEqual(world.rows.get(1325)?.comments, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
