/**
 * Panes that were interrupted or thrashed, the resume and escalation orders they get, and the deliveries a restart killed.
 */
import { afterEach, test } from "node:test";
import { existsSync } from "node:fs";
import { readLedger } from "../../wake/session-endings.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { keptClaimsPath } from "../../wake/ci-class-and-spares.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { deliveryCounts, VOIDED } from "../../wake/seat-reset.ts";
import { gitInvocation, newestOwnCommit, Unreadable } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { readHerdrRestart } from "../../claims/claim-stall.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { NOW, key } from "./claim-stalled-fixture.ts";
import assert from "node:assert/strict";

afterEach(() => forgetActivation());

test("#2470 (9) a RESUME is never behind a `/clear`, even to a standing seat; the same order without the flag IS cleared", () => {
  const sent: string[][] = [];
  const run = (arguments_: string[]) => { sent.push(arguments_); return ""; };
  const order = { session: "worker-capture", causeKey: "handoff/worker-capture/ab", prompt: "You were interrupted." };
  deliver([{ ...order, resume: true }], { agents: [{ label: "worker-capture", status: "idle" }], roster: ["worker-capture"] }, { run });
  assert.equal(sent.some((a) => a.includes("/clear")), false, "the resume goes straight in: the context is what it is for");
  assert.equal(sent.filter((a) => a.includes("prompt")).length, 1);
});

test("#2470 (11a) the restart is READ through a seam: a UTC timestamp, and anything that is not one is `null`, never a time", () => {
  const read = (out: string) => readHerdrRestart(() => out);
  assert.equal(read("ActiveEnterTimestamp=Fri 2026-09-25 12:01:57 UTC\n"), Date.UTC(2026, 8, 25, 12, 1, 57));
  assert.equal(read("ActiveEnterTimestamp=\n"), null, "an inactive unit has no start");
  assert.equal(read("ActiveEnterTimestamp=Fri 2026-09-25 13:01:57 BST\n"), null, "a zone abbreviation is not read as UTC -- that is why the call asks for `--timestamp=utc`");
  assert.equal(readHerdrRestart(() => { throw new Error("systemctl: no bus"); }), null);
  const asked: string[][] = [];
  readHerdrRestart((a) => { asked.push(a); return ""; });
  assert.deepEqual(asked[0], ["--user", "show", "herdr.service", "-p", "ActiveEnterTimestamp", "--timestamp=utc"]);
});

const ledgerOf = (...lines: string[]) => `${lines.join("\n")}\n`;
test("#2470 (11d) a VOIDED delivery is not live and does not spend MAX_DELIVERIES: the re-send REPLACES it in the run", () => {
  const killedAt = NOW - 60_000;
  const fired = Array.from({ length: MAX_DELIVERIES }, (_v, i) => `${killedAt - (MAX_DELIVERIES - 1 - i) * 25 * 60_000}\t${key}`);
  const before = ledgerOf(...fired);
  const read = (text: string) => readLedger("/l", { read: (() => text) as never, now: NOW, judgment: new Set() });
  assert.equal(read(before).has(key), true, "delivered, so the ordinary path would drop the gate's order for the window");
  assert.equal(deliveryCounts("/l", (() => before) as never).get(key), MAX_DELIVERIES, "and the run is AT the cap");
  const voided = ledgerOf(...fired, `${NOW}\t${VOIDED}\t${key}\t${killedAt}`);
  assert.equal(read(voided).has(key), false, "voided: offered again");
  assert.equal(deliveryCounts("/l", (() => voided) as never).get(key), MAX_DELIVERIES - 1, "and the count is where it was before the killed delivery");
  const agents = [{ label: "worker-9", status: "idle" }];
  const order = { session: "worker-9", causeKey: key, prompt: "p", resume: true };
  const stuck = deliver([order], { agents, roster: ["worker-9"] }, { run: () => "", counts: deliveryCounts("/l", (() => before) as never) });
  assert.deepEqual([stuck.sent.length, stuck.stuck.length], [0, 1], "control: without the void the breaker holds it");
  const freed = deliver([order], { agents, roster: ["worker-9"] }, { run: () => "", counts: deliveryCounts("/l", (() => voided) as never) });
  assert.deepEqual([freed.sent.length, freed.stuck.length], [1, 0], "with it the order goes out");
  const two = ledgerOf(`${NOW - 30 * 60_000}\t${key}`, `${NOW - 60_000}\t${key}`, `${NOW}\t${VOIDED}\t${key}\t${NOW - 60_000}`);
  assert.equal(read(two).has(key), false, "the older one is past its window, so it is not live either");
});

test("#2470 the kept-worktree file is beside the wake ledger, with the org's other state", () => {
  assert.equal(keptClaimsPath("/state/wake-ledger"), "/state/kept-claims.json");
  assert.equal(existsSync("/nonexistent-2470"), false);
});

test("#2470 a read's git argv puts `--no-optional-locks` before the subcommand, whatever the subcommand is", () => {
  assert.deepEqual(gitInvocation("/x", ["log", "-1"]), ["-C", "/x", "--no-optional-locks", "log", "-1"]);
});

/** A git whose `rev-parse` exits `status` and whose `log` prints `out`. */
const gitAnswering = (status: number, out = "") => (_directory: string, commandArguments: string[]) => (commandArguments[0] === "rev-parse" ? { status, out: "" } : { status: 0, out });

test("#2470 `newestOwnCommit` is the time of the newest commit beyond main, `null` for none or no such ref, and unreadable when git cannot say", () => {
  assert.equal(newestOwnCommit(gitAnswering(0, "1700000000\n"), "/x", "agent/x-1"), 1_700_000_000_000);
  assert.equal(newestOwnCommit(gitAnswering(0, ""), "/x", "agent/x-1"), null);
  assert.equal(newestOwnCommit(gitAnswering(1), "/x", "agent/x-1"), null);
  assert.throws(() => newestOwnCommit(gitAnswering(128), "/x", "agent/x-1"), Unreadable);
});
