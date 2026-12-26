/**
 * Fixtures live in a scratch directory only: nothing here reaches the fleet, GitHub or a real ledger.
 * `finishTick` is the gate's one caller, and it hands the ledger over. The quiet-tick test asks no herdr, since the quiet exit comes before the roster is read.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseDeferralLog } from "./deferral-log.ts";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { T0, KEY, inTemporary, logOf } from "./deferral-log.test.support.ts";

test("the QUIET tick (nothing offered, nothing queued) ends a deferral that went away: `finishTick` is never reached from there, so the entry itself must", () => {
  inTemporary((directory) => {
    const wake = join(dirname(fileURLToPath(import.meta.url)), "..", "commands/wake-cli.ts");
    writeFileSync(join(directory, "wake-deferred"), `${KEY}\t${T0}\n`);
    const ran = spawnSync(process.execPath, [wake, `--ledger=${join(directory, "wake-ledger")}`], { input: "", encoding: "utf8", env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory() } });
    assert.equal(ran.status, 0, ran.stderr);
    const [span, ...rest] = parseDeferralLog(logOf(directory));
    assert.deepEqual([span.key, span.startMs, span.how, rest.length], [KEY, T0, "gone", 0]);
    assert.ok(span.endMs > T0, "ended by the tick's own clock");
    assert.equal(readFileSync(join(directory, "wake-deferred"), "utf8"), "", "nothing is deferred when nothing is offered, so the stale key is not left to give a later re-deferral the old start");
  });
});
