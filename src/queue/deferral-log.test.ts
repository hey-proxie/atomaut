/**
 * Fixtures live in a scratch directory only: nothing here reaches the fleet, GitHub or a real ledger.
 * `finishTick` is the gate's one caller, and it hands the ledger over. The quiet-tick test asks no herdr, since the quiet exit comes before the roster is read.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFERRAL_LOG_FILE, deferralLogText, endedDeferrals, parseDeferralLog, recordEndedDeferrals } from "./deferral-log.ts";
import type { DeliveryRead } from "./deferral-log.types.ts";
import { deferralAges } from "../wake/merge-queue-wait/deferral-history.ts";
import { ledgerLine } from "../wake/delivery-ledger.ts";
import { T0, KEY, inTemporary, logOf } from "./deferral-log.test.support.ts";

const MINUTE = 60_000;

const noDeliveries = () => [];
const failing = () => { throw new Error("disk full"); };

test("a key present in the previous reading and absent from the current one yields ONE line with its start and its end", () => {
  const ended = endedDeferrals({ previous: new Map([[KEY, T0]]), current: new Map(), deliveries: noDeliveries, now: T0 + 5 * MINUTE });
  assert.deepEqual(ended, [{ key: KEY, startMs: T0, endMs: T0 + 5 * MINUTE, how: "gone" }]);
  assert.equal(deferralLogText(ended), `${KEY}\t${T0}\t${T0 + 5 * MINUTE}\tgone\n`);
});

test("a key still deferred yields no line, and a key first deferred this tick yields none either", () => {
  const still = endedDeferrals({ previous: new Map([[KEY, T0]]), current: new Map([[KEY, T0]]), deliveries: noDeliveries, now: T0 + MINUTE });
  assert.deepEqual(still, []);
  assert.deepEqual(endedDeferrals({ previous: new Map(), current: new Map([[KEY, T0]]), deliveries: noDeliveries, now: T0 }), []);
});

test("`delivered` is the ledger holding that key at or after the start; a delivery BEFORE the start, or of another key, is `gone`", () => {
  const read = (deliveries: DeliveryRead[]) => endedDeferrals({ previous: new Map([[KEY, T0]]), current: new Map(), deliveries: () => deliveries, now: T0 + MINUTE })[0].how;
  assert.equal(read([{ at: T0 + MINUTE, key: KEY }]), "delivered");
  assert.equal(read([{ at: T0, key: KEY }]), "delivered", "at the start counts: the order went out the tick it was first deferred, as a retry");
  assert.equal(read([{ at: T0 - 1, key: KEY }]), "gone", "an earlier delivery of the same key is the PREVIOUS span's");
  assert.equal(read([{ at: T0 + MINUTE, key: "orchestrator/other/pr-1" }]), "gone");
});

test("the ledger is read only when something ended", () => {
  let reads = 0;
  const counting = () => { reads += 1; return []; };
  endedDeferrals({ previous: new Map([[KEY, T0]]), current: new Map([[KEY, T0]]), deliveries: counting, now: T0 });
  assert.equal(reads, 0);
  endedDeferrals({ previous: new Map([[KEY, T0]]), current: new Map(), deliveries: counting, now: T0 });
  assert.equal(reads, 1);
});

/**
 * One tick as the gate runs it: `deferralAges` over this tick's deferred keys, the ledger beside the file.
 * @param directory the scratch directory holding the deferred file and the ledger
 * @param keys the keys deferred this tick
 * @param now the tick's clock, in milliseconds
 */
function tick(directory: string, keys: string[], now: number) {
  return deferralAges(join(directory, "wake-deferred"), { keys, now }, { ledgerPath: join(directory, "wake-ledger") });
}

test("through the gate's own writer: a deferral is logged by the tick that ENDS it, once, with how it ended", () => {
  inTemporary((directory) => {
    tick(directory, [KEY], T0);
    tick(directory, [KEY], T0 + 2 * MINUTE);
    assert.equal(logOf(directory), "", "a deferral still open is not in the log");
    writeFileSync(join(directory, "wake-ledger"), ledgerLine(T0 + 4 * MINUTE, KEY));
    tick(directory, [], T0 + 4 * MINUTE);
    assert.equal(logOf(directory), `${KEY}\t${T0}\t${T0 + 4 * MINUTE}\tdelivered\n`);
    tick(directory, [], T0 + 6 * MINUTE);
    tick(directory, [], T0 + 6 * MINUTE);
    assert.equal(logOf(directory).split("\n").filter(Boolean).length, 1, "the same tick run again appends nothing twice");
  });
});

test("a key that reappears after its delivery starts a NEW span, and a span that left with no delivery is `gone`", () => {
  inTemporary((directory) => {
    writeFileSync(join(directory, "wake-ledger"), ledgerLine(T0 + 2 * MINUTE, KEY));
    tick(directory, [KEY], T0);
    tick(directory, [], T0 + 2 * MINUTE);
    tick(directory, [KEY], T0 + 10 * MINUTE);
    tick(directory, [], T0 + 13 * MINUTE);
    assert.deepEqual(parseDeferralLog(logOf(directory)), [
      { key: KEY, startMs: T0, endMs: T0 + 2 * MINUTE, how: "delivered" },
      { key: KEY, startMs: T0 + 10 * MINUTE, endMs: T0 + 13 * MINUTE, how: "gone" },
    ]);
  });
});

test("the log is appended BEFORE `wake-deferred` is rewritten: a failed append leaves the old file, so the ending is found again", () => {
  inTemporary((directory) => {
    tick(directory, [KEY], T0);
    assert.throws(() => recordEndedDeferrals({ logPath: join(directory, DEFERRAL_LOG_FILE), previous: new Map([[KEY, T0]]), current: new Map(), deliveries: noDeliveries, now: T0 + MINUTE, append: failing }), /disk full/);
    assert.equal(readFileSync(join(directory, "wake-deferred"), "utf8"), `${KEY}\t${T0}\n`);
    tick(directory, [], T0 + 2 * MINUTE);
    assert.equal(logOf(directory), `${KEY}\t${T0}\t${T0 + 2 * MINUTE}\tgone\n`);
  });
});

test("a caller that names no ledger keeps no log (it could not say `delivered`), and the gate's own call names one", () => {
  inTemporary((directory) => {
    deferralAges(join(directory, "wake-deferred"), { keys: [KEY], now: T0 });
    deferralAges(join(directory, "wake-deferred"), { keys: [], now: T0 + MINUTE });
    assert.equal(logOf(directory), "");
  });
  const here = dirname(fileURLToPath(import.meta.url));
  const wake = readFileSync(join(here, "..", "wake.ts"), "utf8");
  assert.match(wake, /deferralAges\(`\$\{dirname\(ledgerPath\)\}\/wake-deferred`, \{ keys, now: Date\.now\(\) \}, \{ ledgerPath \}\)/);
});

test("a line that does not parse THROWS, naming the file, as readDeferralHistory does", () => {
  assert.deepEqual(parseDeferralLog(`${KEY}\t${T0}\t${T0 + 1}\tdelivered\n\n`), [{ key: KEY, startMs: T0, endMs: T0 + 1, how: "delivered" }]);
  for (const bad of [`${KEY}\t${T0}`, `${KEY}\t${T0}\t${T0 + 1}`, `${KEY}\t${T0}\t${T0 + 1}\tmaybe`, `${KEY}\tx\t${T0}\tgone`, `${KEY}\t${T0}\t${T0 - 1}\tgone`, `${KEY}\t${T0}\t${T0 + 1}\tgone\textra`, `\t${T0}\t${T0 + 1}\tgone`]) {
    assert.throws(() => parseDeferralLog(bad, "/x/wake-deferral-log"), /\/x\/wake-deferral-log has a line that is not/, bad);
  }
});

test("the default append creates the log's directory and writes the line", () => {
  inTemporary((directory) => {
    const logPath = join(directory, "nested", DEFERRAL_LOG_FILE);
    recordEndedDeferrals({ logPath, previous: new Map([[KEY, T0]]), current: new Map(), deliveries: noDeliveries, now: T0 + MINUTE });
    assert.equal(readFileSync(logPath, "utf8"), `${KEY}\t${T0}\t${T0 + MINUTE}\tgone\n`);
  });
});
