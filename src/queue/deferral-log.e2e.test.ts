/**
 * Fixtures live in a scratch directory only: nothing here reaches the fleet, GitHub or a real ledger.
 * `finishTick` is the gate's one caller, and it hands the ledger over. The quiet-tick test asks no herdr, since the quiet exit comes before the roster is read.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFERRAL_LOG_FILE, parseDeferralLog } from "./deferral-log.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";

const T0 = 1_000_000_000_000;
const KEY = "orchestrator/pr-review-blocked/pr-3406";

function inTmp(body: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "deferral-log-"));
  try { body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

const logOf = (dir: string) => { try { return readFileSync(join(dir, DEFERRAL_LOG_FILE), "utf8"); } catch (cause) { if ((cause as any).code === "ENOENT") return ""; throw cause; } };

test("the QUIET tick (nothing offered, nothing queued) ends a deferral that went away: `finishTick` is never reached from there, so the entry itself must", () => {
  inTmp((dir) => {
    const wake = join(dirname(fileURLToPath(import.meta.url)), "..", "wake.ts");
    writeFileSync(join(dir, "wake-deferred"), `${KEY}\t${T0}\n`);
    const ran = spawnSync(process.execPath, [wake, `--ledger=${join(dir, "wake-ledger")}`], { input: "", encoding: "utf8", env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir() } });
    assert.equal(ran.status, 0, ran.stderr);
    const [span, ...rest] = parseDeferralLog(logOf(dir));
    assert.deepEqual([span.key, span.startMs, span.how, rest.length], [KEY, T0, "gone", 0]);
    assert.ok(span.endMs > T0, "ended by the tick's own clock");
    assert.equal(readFileSync(join(dir, "wake-deferred"), "utf8"), "", "nothing is deferred when nothing is offered, so the stale key is not left to give a later re-deferral the old start");
  });
});
