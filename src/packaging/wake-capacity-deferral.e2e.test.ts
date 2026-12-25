// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here reaches `gh`: the report is a pure function and the one child process is `finishTick` over injected arguments
/**
 * THE LIMIT IS WRITTEN OUT AS 30 MINUTES, never as the constant: a test built from `CAPACITY_WAIT_LIMIT_MS` moves with it, so changing the limit would leave it green.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spentSeen } from "../wake/exit-and-limits.ts";
import { idleStats } from "../org-retro/journal-stats-and-verdicts.ts";

const MINUTE = 60_000;
const WAKE = fileURLToPath(new URL("../wake.ts", import.meta.url));
const KEY = "engineers/ready-row-unclaimed/3254";
const HELD = (n: number) => `worker-${n}=${spentSeen([n])}`;
const SEATS = `${HELD(3161)}, worker-3209=working, ${HELD(3198)}, worker-3212=working`;
const ALLOWED = `${KEY}: no engineer is idle and allowed to claim (${SEATS})`;

test("#3266 DONE-WHEN 3: `idleStats` counts a `ready-row-unclaimed` offer in both forms, so the idle-minutes figure is the same on the same journal", () => {
  const tick = (...messages: string[]) => ["Starting a11ign-work-tick.service - tick", ...messages];
  const old = idleStats([
    ...tick("UNDELIVERED engineers/ready-row-unclaimed/1: no engineer is idle ()"),
    ...tick("UNDELIVERED ceo/x/1: \"ceo\" is working"),
  ].map((message, at) => ({ at, message })));
  const now = idleStats([
    ...tick("DEFERRED engineers/ready-row-unclaimed/1: no engineer is idle (w=working) (waiting 2 min; retried next tick)"),
    ...tick("DEFERRED ceo/x/1: \"ceo\" is working (waiting 2 min; retried next tick)"),
  ].map((message, at) => ({ at, message })));
  assert.equal(old.ticksWithIdleOffer, 1, "positive control: the UNDELIVERED form is counted");
  assert.deepEqual(now, old);
});

function inTmp<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "wake-capacity-"));
  try { return body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

/**
 * `tick` with the refusal already remembered as first deferred `minutes` ago, the way the ledger keeps it.
 * @param dir the temporary folder that holds the ledger
 * @param minutes how long ago the refusal was first deferred
 */
function tickAfterDeferral(dir: string, minutes: number) {
  writeFileSync(join(dir, "wake-deferred"), `${KEY}\t${Date.now() - minutes * MINUTE}\n`);
  return tick(dir, [ALLOWED]);
}

/**
 * `finishTick` over the given refusals in a child process (it ends with `process.exit`), against a ledger in `dir`.
 * @param dir the temporary folder that holds the ledger
 * @param gateRefused the refusal lines the gate sent back
 */
function tick(dir: string, gateRefused: string[]) {
  const code = `import { finishTick } from ${JSON.stringify(WAKE)};
    finishTick({ handed: { sent: [], refused: [], ids: [], busied: new Set() }, sent: [],
      gateRefused: ${JSON.stringify(gateRefused)}, stuck: [], outaged: [], ledgerPath: ${JSON.stringify(join(dir, "wake-ledger"))}, unavailable: () => null });`;
  const ran = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
  return { status: ran.status, stderr: ran.stderr };
}

test("#3266: a tick whose only refusal is a capacity wait writes DEFERRED, no `nowhere to go`, and exits 0", () => {
  inTmp((dir) => {
    const got = tick(dir, [ALLOWED]);
    assert.equal(got.status, 0, got.stderr);
    assert.match(got.stderr, /^DEFERRED engineers\/ready-row-unclaimed\/3254: /m);
    assert.doesNotMatch(got.stderr, /nowhere to go|UNDELIVERED/);
  });
});

test("#3266: the same wait, remembered as first deferred 31 minutes ago, exits 1 as `nowhere to go`", () => {
  inTmp((dir) => {
    const got = tickAfterDeferral(dir, 31);
    assert.equal(got.status, 1, got.stderr);
    assert.match(got.stderr, /^UNDELIVERED engineers\/ready-row-unclaimed\/3254: .*\(deferred 31 min, over the 30-minute limit/m);
    assert.match(got.stderr, /1 order\(s\) had nowhere to go/);
  });
});

test("#3266 POSITIVE CONTROL: an idle-seat refusal alone still exits 1 (the exit code can fire)", () => {
  inTmp((dir) => {
    const got = tick(dir, [`${KEY}: no engineer is idle and allowed to claim (worker-judge=holds #1926 in build)`]);
    assert.equal(got.status, 1, got.stderr);
    assert.match(got.stderr, /1 order\(s\) had nowhere to go/);
  });
});
