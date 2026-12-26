// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is an injected seam; nothing imported reaches the real one
/**
 * This file stays apart from `wake.test.ts`, because that file reaches `gh` and the token-less acceptance job refuses it.
 * A tick here is `deliver` and `finishTick` over a real ledger file, in this process; one run of the entry after another is `wake-escalation-answered.e2e.test.ts`'s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { escalateStuck } from "../../wake/merge-queue-wait.ts";
import { escalatedKeys } from "../../wake/session-endings.ts";
import { deliveryCounts, ledgerKeyOf, ESCALATED, RESET } from "../../wake/seat-reset.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { parseOrders } from "../../wake/seat-reset.ts";
import { finishTick } from "../../wake.ts";
import type { DirectoryBody } from "../../claims/idle-claimant-stopped.types.ts";
import type { ExitRestore, FinishedTick } from "./wake-escalation-answered.types.ts";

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
 * One tick over the ledger in `directory`: the delivery decides what is stuck and the tick's end escalates it, as `main` does, with `gh` recorded.
 * The ledger is a real file, because a test that handed `escalateStuck` its memory would pass with the writer deleted.
 * @param directory the temporary folder holding the ledger
 * @param orders the order lines
 * @param options the optional settings
 * @param options.ghFails when true, every `gh` call is refused
 */
function tick(directory: string, orders: string[], { ghFails = false } = {}) {
  const ledger = join(directory, "wake-ledger");
  const asked: string[] = [];
  const gh = (commandArguments: string[]) => {
    asked.push(commandArguments.join(" "));
    if (ghFails) throw new Error("refused");
    return "";
  };
  const got = deliver(parseOrders(`${orders.join("\n")}\n`), { agents: [], roster: [] }, { counts: deliveryCounts(ledger), run: () => "{}", record: () => undefined });
  const stderr = finished({ ledger, got, gh });
  return { ran: { stderr }, labels: asked.filter((line) => line.includes("--add-label")), ledger: readFileSync(ledger, "utf8") };
}

/**
 * The tick's end, with the process's exit held back and its stderr read.
 * @param given what the tick ends with
 * @param given.ledger the ledger's path
 * @param given.got what the delivery answered
 * @param given.gh the `gh` an escalation runs
 */
function finished({ ledger, got, gh }: FinishedTick): string {
  const said: string[] = [];
  endHeld(holdExit(said), { handed: { sent: [], refused: [] } as never, sent: got.sent, gateRefused: got.refused, stuck: got.stuck, outaged: got.outaged, ledgerPath: ledger, unavailable: () => null,
    seams: { run: gh, ask: { post: () => undefined, stateOf: () => "idle", now: Date.now } } });
  return said.join("");
}

/**
 * Ends the tick while the exit is held, and puts it back.
 * @param restore puts the exit and stderr back
 * @param given what the tick ends with
 */
function endHeld(restore: ExitRestore, given: Parameters<typeof finishTick>[0]): void {
  try {
    exitsThrough(given);
  } finally {
    restore();
  }
}

/**
 * Makes `process.exit` throw and collects stderr into `said`; returns what puts both back.
 * @param said where each write goes
 */
function holdExit(said: string[]): ExitRestore {
  const real = { exit: process.exit, write: process.stderr.write };
  process.exit = (() => {
    throw EXITED;
  }) as typeof process.exit;
  process.stderr.write = ((text: string) => (said.push(text), true)) as typeof process.stderr.write;
  return () => {
    Object.assign(process, { exit: real.exit });
    process.stderr.write = real.write;
  };
}

const EXITED = new Error("the tick exited");

function exitsThrough(given: Parameters<typeof finishTick>[0]): void {
  try {
    finishTick(given);
  } catch (error) {
    if (error !== EXITED) throw error;
  }
}

function withLedger<T>(seed: string, body: DirectoryBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "wake-escalation-"));
  try {
    writeFileSync(join(directory, "wake-ledger"), seed);
    return body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("#2462 POSITIVE: a CHANGED key at the cap escalates, on the same row as an escalated one", () => {
  const seed = sixDeliveries(KEY) + marker(ESCALATED, KEY, LONG_AGO + MARKED_AT) + sixDeliveries(CHANGED_KEY, LONG_AGO + MINUTE);
  withLedger(seed, (directory) => {
    const { ran, labels } = tick(directory, [order(KEY), order(CHANGED_KEY)]);
    assert.deepEqual(labels, [ESCALATION_LABEL_EDIT], ran.stderr);
    assert.match(ran.stderr, new RegExp(String.raw`ALREADY ESCALATED #2451 \(${KEY}\)`), "the old key is the one held back");
    assert.match(ran.stderr, /ESCALATED #2451 -> answer:ceo/, "the changed key is the one that went");
  });
});

test("#2462 POSITIVE: the SAME key escalates again after a RESET, which is what ends a run", () => {
  const seed = sixDeliveries(RESET_KEY) + marker(ESCALATED, RESET_KEY, LONG_AGO + MARKED_AT)
    + marker(RESET, RESET_KEY, LONG_AGO + RESET_AT) + sixDeliveries(RESET_KEY, LONG_AGO + SECOND_RUN_AT);
  withLedger(seed, (directory) => {
    const reset = tick(directory, [order(RESET_KEY)]);
    assert.deepEqual(reset.labels, [RESET_LABEL_EDIT], reset.ran.stderr);
  });
  withLedger(sixDeliveries(RESET_KEY) + marker(ESCALATED, RESET_KEY, LONG_AGO + MARKED_AT), (directory) => {
    assert.deepEqual(tick(directory, [order(RESET_KEY)]).labels, [], "no RESET, no new run: held back");
  });
});

test("#2462 a `gh` refusal is NOT recorded, so the next tick tries again (the alarm may not fail silently)", () => {
  withLedger(sixDeliveries(KEY), (directory) => {
    const refused = tick(directory, [order(KEY)], { ghFails: true });
    assert.match(refused.ran.stderr, /COULD NOT ESCALATE #2451/, refused.ran.stderr);
    assert.ok(!refused.ledger.includes(ESCALATED), "nothing was labelled, so nothing is marked escalated");
    assert.deepEqual(tick(directory, [order(KEY)]).labels, [ESCALATION_LABEL_EDIT]);
  });
});

test("#2462 a ledger that cannot record the escalation says so, and the label still went", () => {
  const log: string[] = [];
  const ran: string[][] = [];
  const labelled = escalateStuck([`${KEY}: delivered 6 times`], { run: (commandArguments) => { ran.push(commandArguments); return ""; }, log: (line) => { log.push(line); }, record: () => { throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); } });
  assert.deepEqual(labelled, [2451]);
  assert.match(log.join(""), /COULD NOT RECORD the escalation of #2451, so the next tick labels it again: ENOSPC/);
  assert.ok(ran.length === 1, "the label was applied once");
});

test("#2462 the marker is a marker: it is not a delivery, and it does not count toward the cap or the dedupe", () => {
  const seed = sixDeliveries(KEY) + marker(ESCALATED, KEY, LONG_AGO + MARKED_AT);
  const read = () => seed;
  assert.equal(ledgerKeyOf(`${ESCALATED}\t${KEY}`), `${ESCALATED}\t${KEY}`);
  assert.equal(deliveryCounts("p", read).get(KEY), MAX_DELIVERIES, "an alarm does not add a seventh delivery");
  assert.ok(deliveryCounts("p", read).keys().every((k) => !k.startsWith(ESCALATED)), "and is not a key of its own");
  assert.deepEqual([...escalatedKeys("p", read)], [KEY]);
  assert.deepEqual([...escalatedKeys("p", () => seed + marker(RESET, KEY, LONG_AGO + RESET_AT))], [],
    "a RESET after the mark ends the run and clears it");
  const missingLedger = join(tmpdir(), "no-such-wake-ledger-2462");
  assert.equal(escalatedKeys(missingLedger).size, 0,
    "a missing ledger is an empty memory, not an error");
});

test("#2462 a delivery after the mark means the run began again, so the mark does not outlive its run", () => {
  const seed = sixDeliveries(KEY) + marker(ESCALATED, KEY, LONG_AGO + MARKED_AT) + `${LONG_AGO + RESET_AT}\t${KEY}\n`;
  assert.deepEqual([...escalatedKeys("p", () => seed)], []);
});

test("#2462 the writer appends the exact line the reader clears", () => {
  withLedger("", (directory) => {
    const ledger = join(directory, "wake-ledger");
    appendFileSync(ledger, marker(ESCALATED, KEY, 1));
    assert.deepEqual([...escalatedKeys(ledger)], [KEY]);
    appendFileSync(ledger, marker(RESET, KEY, 2));
    assert.deepEqual([...escalatedKeys(ledger)], []);
  });
});
