// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH or an injected seam; nothing imported reaches the real one
/**
 * This file stays apart from `wake.test.ts`, because that file reaches `gh` and the token-less acceptance job refuses it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, appendFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { escalateStuck } from "../wake/merge-queue-wait.ts";
import { escalatedKeys } from "../wake/session-endings.ts";
import { deliveryCounts, ledgerKeyOf, ESCALATED, RESET } from "../wake/seat-reset.ts";
import { MAX_DELIVERIES } from "../wake/fyi-delivery-and-limits.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";

const WAKE_ENTRY = fileURLToPath(new URL("../wake.ts", import.meta.url));
const STUB_MODE = 0o755;
const MINUTE = 60_000;
const DELIVERY_GAP = 20 * MINUTE;
const HOUR = 60 * MINUTE;
/** The mark falls after the six deliveries have all been made. */
const MARKED_AT = 3 * HOUR;
const RESET_AT = 4 * HOUR;
const SECOND_RUN_AT = 5 * HOUR;
const ESCALATION_LABEL_EDIT = "issue edit 2451 --add-label answer:ceo";
const RESET_LABEL_EDIT = "issue edit 2223 --add-label answer:ceo";
/** The date is days before the tick, so the deliveries are past every TTL. */
const LONG_AGO = Date.UTC(2026, 8, 22, 0, 0, 0);
const KEY = "worker-5/blocker-cleared/row-2451/2340";
const CHANGED_KEY = "worker-5/blocker-cleared/row-2451/2340.2341";
const RESET_KEY = "worker-13/blocker-cleared/row-2223/2247";
const order = (causeKey: string) => JSON.stringify({ session: "worker-5", cause: "blocker-cleared", causeKey,
  prompt: "the blocker on this row cleared" });
/**
 * Six deliveries twenty minutes apart: the cap, reached the way the org reaches it.
 * @param key the cause key the deliveries are for
 * @param from when the first delivery was made, in milliseconds
 */
const sixDeliveries = (key: string, from = LONG_AGO) =>
  Array.from({ length: MAX_DELIVERIES }, (_, i) => `${from + i * DELIVERY_GAP}\t${key}\tworker-5\n`).join("");
const marker = (kind: string, key: string, at: number) => `${at}\t${kind}\t${key}\n`;

/**
 * One tick of the real entry over `ledger`, and every `gh` argument line it issued.
 * The entry runs with PATH stubs over a real ledger file, because a test that handed `escalateStuck` its memory would pass with the writer deleted.
 * Removing the label leaves the state the gate saw before it escalated, so the ledger mark is the only record that it did.
 * @param dir the temporary folder holding the ledger and the `gh` and `herdr` stubs
 * @param orders the order lines piped into the entry
 * @param options the optional settings for the stubs
 * @param options.ghFails when true, every `gh` call is refused
 */
function tick(dir: string, orders: string[], { ghFails = false } = {}) {
  const ghLog = join(dir, "gh-calls");
  writeFileSync(ghLog, "");
  writeFileSync(join(dir, "herdr"), `#!/bin/sh\nprintf '%s' '{"result":{"workspaces":[]}}'\n`);
  writeFileSync(join(dir, "gh"), `#!/bin/sh\necho "$*" >> '${ghLog}'\n${ghFails ? "echo refused >&2\nexit 1\n" : ""}`);
  for (const name of ["herdr", "gh"]) chmodSync(join(dir, name), STUB_MODE);
  const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(dir, "wake-ledger")}`], {
    input: `${orders.join("\n")}\n`, encoding: "utf8",
    env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), PATH: `${dir}:${process.env.PATH ?? ""}` } });
  const labels = readFileSync(ghLog, "utf8").split("\n").filter((line) => line.includes("--add-label"));
  return { ran, labels, ledger: readFileSync(join(dir, "wake-ledger"), "utf8") };
}

function withLedger<T>(seed: string, body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "wake-escalation-"));
  try {
    writeFileSync(join(dir, "wake-ledger"), seed);
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("#2462 THE NEGATIVE: a key escalated on tick 1 and unchanged on tick 2 is NOT labelled again", () => {
  withLedger(sixDeliveries(KEY), (dir) => {
    const first = tick(dir, [order(KEY)]);
    assert.deepEqual(first.labels, [ESCALATION_LABEL_EDIT], first.ran.stderr);
    assert.match(first.ledger, new RegExp(`\\t${ESCALATED}\\t${KEY.replaceAll("/", "\\/")}\\n`),
      "the escalation is written down where the next tick reads it");
    const second = tick(dir, [order(KEY)]);
    assert.deepEqual(second.labels, [], `the removal was an answer, and the gate re-labelled: ${second.ran.stderr}`);
    assert.match(second.ran.stderr, /ALREADY ESCALATED #2451/, "the skip is said, not silent");
    const third = tick(dir, [order(KEY)]);
    assert.deepEqual(third.labels, [], "and it stays off tick after tick, not merely once");
  });
});

test("#2462 POSITIVE: a CHANGED key at the cap escalates, on the same row as an escalated one", () => {
  const seed = sixDeliveries(KEY) + marker(ESCALATED, KEY, LONG_AGO + MARKED_AT) + sixDeliveries(CHANGED_KEY, LONG_AGO + MINUTE);
  withLedger(seed, (dir) => {
    const { ran, labels } = tick(dir, [order(KEY), order(CHANGED_KEY)]);
    assert.deepEqual(labels, [ESCALATION_LABEL_EDIT], ran.stderr);
    assert.match(ran.stderr, new RegExp(`ALREADY ESCALATED #2451 \\(${KEY}\\)`), "the old key is the one held back");
    assert.match(ran.stderr, /ESCALATED #2451 -> answer:ceo/, "the changed key is the one that went");
  });
});

test("#2462 POSITIVE: the SAME key escalates again after a RESET, which is what ends a run", () => {
  const seed = sixDeliveries(RESET_KEY) + marker(ESCALATED, RESET_KEY, LONG_AGO + MARKED_AT)
    + marker(RESET, RESET_KEY, LONG_AGO + RESET_AT) + sixDeliveries(RESET_KEY, LONG_AGO + SECOND_RUN_AT);
  withLedger(seed, (dir) => {
    const reset = tick(dir, [order(RESET_KEY)]);
    assert.deepEqual(reset.labels, [RESET_LABEL_EDIT], reset.ran.stderr);
  });
  withLedger(sixDeliveries(RESET_KEY) + marker(ESCALATED, RESET_KEY, LONG_AGO + MARKED_AT), (dir) => {
    assert.deepEqual(tick(dir, [order(RESET_KEY)]).labels, [], "no RESET, no new run: held back");
  });
});

test("#2462 a `gh` refusal is NOT recorded, so the next tick tries again (the alarm may not fail silently)", () => {
  withLedger(sixDeliveries(KEY), (dir) => {
    const refused = tick(dir, [order(KEY)], { ghFails: true });
    assert.match(refused.ran.stderr, /COULD NOT ESCALATE #2451/, refused.ran.stderr);
    assert.ok(!refused.ledger.includes(ESCALATED), "nothing was labelled, so nothing is marked escalated");
    assert.deepEqual(tick(dir, [order(KEY)]).labels, [ESCALATION_LABEL_EDIT]);
  });
});

test("#2462 a ledger that cannot record the escalation says so, and the label still went", () => {
  const log: string[] = [];
  const ran: string[][] = [];
  const labelled = escalateStuck([`${KEY}: delivered 6 times`], (args) => { ran.push(args); return ""; }, { log: (line) => log.push(line), record: () => { throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); } });
  assert.deepEqual(labelled, [2451]);
  assert.match(log.join(""), /COULD NOT RECORD the escalation of #2451, so the next tick labels it again: ENOSPC/);
  assert.ok(ran.length === 1, "the label was applied once");
});

test("#2462 the marker is a marker: it is not a delivery, and it does not count toward the cap or the dedupe", () => {
  const seed = sixDeliveries(KEY) + marker(ESCALATED, KEY, LONG_AGO + MARKED_AT);
  const read = () => seed;
  assert.equal(ledgerKeyOf(`${ESCALATED}\t${KEY}`), `${ESCALATED}\t${KEY}`);
  assert.equal(deliveryCounts("p", read).get(KEY), MAX_DELIVERIES, "an alarm does not add a seventh delivery");
  assert.ok(![...deliveryCounts("p", read).keys()].some((k) => k.startsWith(ESCALATED)), "and is not a key of its own");
  assert.deepEqual([...escalatedKeys("p", read)], [KEY]);
  assert.deepEqual([...escalatedKeys("p", () => seed + marker(RESET, KEY, LONG_AGO + RESET_AT))], [],
    "a RESET after the mark ends the run and clears it");
  assert.equal(escalatedKeys(join(tmpdir(), "no-such-wake-ledger-2462")).size, 0,
    "a missing ledger is an empty memory, not an error");
});

test("#2462 a delivery after the mark means the run began again, so the mark does not outlive its run", () => {
  const seed = sixDeliveries(KEY) + marker(ESCALATED, KEY, LONG_AGO + MARKED_AT) + `${LONG_AGO + RESET_AT}\t${KEY}\n`;
  assert.deepEqual([...escalatedKeys("p", () => seed)], []);
});

test("#2462 the writer appends the exact line the reader clears", () => {
  withLedger("", (dir) => {
    const ledger = join(dir, "wake-ledger");
    appendFileSync(ledger, marker(ESCALATED, KEY, 1));
    assert.deepEqual([...escalatedKeys(ledger)], [KEY]);
    appendFileSync(ledger, marker(RESET, KEY, 2));
    assert.deepEqual([...escalatedKeys(ledger)], []);
  });
});
