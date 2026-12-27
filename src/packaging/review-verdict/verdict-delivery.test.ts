import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";
import { withMachineryFlag } from "../../org-health.ts";
import { emptyCanaryState } from "../../org-health/fleet-build-readings.ts";
import { OUTSIDE, outsideVerdictBlock, postOutsideVerdicts, VERDICT_DELIVERY_FLAG, type DoorRun } from "../../review/review-trust.ts";
import { postOutsideVerdictsOf } from "../../wake/fyi-delivery-and-limits.ts";
import { parseVerdictLedger, recordWrittenVerdicts, VERDICT_LEDGER_FILE } from "../../pulls/verdict-delivery.ts";
import type { PaneOptions } from "./verdict-delivery.test.types.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-10-16T12:00:00Z");
const HEAD = "5b1615ab".repeat(5);
const SHORT_HEAD = HEAD.slice(0, 8);
afterEach(() => forgetActivation());

/** The verdict block of pull request 1650 as the outside reviewer's pane holds it: a bulleted block that is not convinced. */
const readOutsidePane = () => pane(1650, { verdict: "not-convinced", bullet: true });

/**
 * A verdict block the way a reviewer writes it in its pane.
 *
 * @param pr the pull request number the verdict is for
 * @param options the verdict word, and the optional parts of the block
 * @param options.verdict the verdict word
 * @param options.bullet whether the first line carries the bullet Codex puts before the first line of its final message
 * @param options.body the body text that follows the verdict line
 */
function pane(pr: number, { verdict, bullet = false, body = "**Review body**" }: PaneOptions): string {
  return ["some review output", `${bullet ? "• " : ""}BEGIN REVIEW VERDICT #${pr} at ${HEAD}`, `verdict: ${verdict}`, body, `END REVIEW VERDICT #${pr}`].join("\n");
}

test("#1649 (1) THE DROP: the strict reader rejects a bulleted block; the delivery reader reads it, and the body keeps its own bullet", () => {
  const block = pane(1615, { verdict: "convinced", bullet: true, body: "• a bullet in the body" });
  assert.equal(outsideVerdictBlock(block, 1615), null, "the strict reader is what dropped #1615's verdict");
  assert.deepEqual(outsideVerdictBlock(block, 1615, { bulleted: true }), { head: HEAD, verdict: "convinced", body: "• a bullet in the body" });
  assert.equal(outsideVerdictBlock(pane(1615, { verdict: "convinced" }), 1615, { bulleted: true })?.verdict, "convinced", "an unbulleted block reads the same");
});

test("#1649 (2) THE FLAG: OFF does not post a bulleted block; ON posts it once, through the door, as the reviewer", () => {
  const calls: string[][] = [];
  const door: DoorRun = (_file, arguments_) => { calls.push(arguments_); };
  const outside = [{ session: "reviewer-1650", pr: 1650 }];
  assert.deepEqual(postOutsideVerdicts({ outside, read: readOutsidePane, env: () => ({}), door: "door", run: door }), [], "the flag is OFF by default: the strict reader");
  assert.equal(calls.length, 0);
  const posted = postOutsideVerdicts({ outside, read: readOutsidePane, env: () => ({}), door: "door", run: door, delivery: true });
  assert.deepEqual(posted, [`posted the not-convinced verdict for #1650 at ${SHORT_HEAD} from outside reviewer reviewer-1650`]);
  assert.equal(calls.length, 1);
  assert.deepEqual(postOutsideVerdicts({ outside, read: readOutsidePane, env: () => ({}), door: "door", run: door, delivery: true }), [], "the same block in the scrollback is not posted again");
  assert.equal(calls.length, 1);
});

test("#1649 (3) THE RECORD: a written verdict keeps its first time", () => {
  const directory = temporaryDirectory("verdict-delivery-");
  const written = [{ session: "reviewer-1651", pr: 1651, head: HEAD, verdict: "convinced" as const }];
  assert.equal(recordWrittenVerdicts({ dir: directory, written, now: T0 }), null);
  assert.equal(recordWrittenVerdicts({ dir: directory, written, now: T0 + 5 * MINUTE }), null, "a verdict seen again is not written again");
  const ledger = readFileSync(join(directory, VERDICT_LEDGER_FILE), "utf8");
  assert.equal(parseVerdictLedger(ledger)[`reviewer-1651@${HEAD}`]?.seenAt, T0, "the clock starts when it was first written");
});

test("#1649 (3) THE RECORD refuses a file that does not parse, and the writer says the verdict was not recorded", () => {
  const directory = temporaryDirectory("verdict-ledger-bad-");
  assert.throws(() => parseVerdictLedger("[]"), /not an object of written verdicts/);
  writeFileSync(join(directory, VERDICT_LEDGER_FILE), "{ not json");
  assert.match(recordWrittenVerdicts({ dir: directory, written: [{ session: "reviewer-1654", pr: 1654, head: HEAD, verdict: "convinced" }], now: T0 }) ?? "", /verdict-written not recorded/);
});

/**
 * The herdr calls of the wake test: a pane read answers with the bulleted block; any other call is a failure.
 * @param arguments_ the herdr command's arguments
 */
const herdrRun = (arguments_: string[]) => {
  if (arguments_.includes("read")) return pane(1654, { verdict: "convinced", bullet: true });
  throw new Error(`unexpected herdr call: ${arguments_.join(" ")}`);
};

/**
 * Turns `reviews.verdictDelivery` ON in a state directory, as `machinery:flag` does.
 *
 * @param directory the state directory to switch the flag on in
 */
function switchDeliveryOn(directory: string): void {
  const state = withMachineryFlag(emptyCanaryState(), { name: VERDICT_DELIVERY_FLAG, on: true });
  writeFileSync(join(directory, CANARY_STATE_FILE), `${JSON.stringify(state, null, 1)}\n`);
}

test("#1649 (6) THE WAKE SIDE: with the flag OFF a tick records nothing and posts nothing; ON it records the bulleted verdict and posts it once", () => {
  const directory = temporaryDirectory("verdict-wake-");
  const registry = { "reviewer-1654": { spawnedAt: T0, trust: OUTSIDE } };
  const calls: string[][] = [];
  const door: DoorRun = (_file, arguments_) => { calls.push(arguments_); };
  assert.deepEqual(postOutsideVerdictsOf(registry, herdrRun, { doorRun: door, dir: directory }), [], "the flag is OFF: the strict reader posts nothing, and says nothing");
  assert.equal(calls.length, 0);
  assert.throws(() => readFileSync(join(directory, VERDICT_LEDGER_FILE), "utf8"), "the flag is OFF: no record is written");

  switchDeliveryOn(directory);
  assert.deepEqual(postOutsideVerdictsOf(registry, herdrRun, { doorRun: door, dir: directory }), [`posted the convinced verdict for #1654 at ${SHORT_HEAD} from outside reviewer reviewer-1654`]);
  assert.equal(calls.length, 1, "ON: the bulleted block is posted through the door");
  const ledger = parseVerdictLedger(readFileSync(join(directory, VERDICT_LEDGER_FILE), "utf8"));
  assert.deepEqual(Object.keys(ledger), [`reviewer-1654@${HEAD}`], "ON: the bulleted block is recorded");
  assert.equal(ledger[`reviewer-1654@${HEAD}`]?.verdict, "convinced");
  assert.equal(ledger[`reviewer-1654@${HEAD}`]?.pr, 1654);

  const quiet = temporaryDirectory("verdict-wake-quiet-");
  switchDeliveryOn(quiet);
  assert.deepEqual(postOutsideVerdictsOf(registry, () => "no verdict in this pane", { doorRun: door, dir: quiet }), []);
  assert.throws(() => readFileSync(join(quiet, VERDICT_LEDGER_FILE), "utf8"), "a pane with no block writes no record");
});
