// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { copyToolAndProject, importClosure } from "../copied-tool-fixture.ts";
import { afterGate, GATE, EXIT as TICK_EXIT } from "../../work-tick.ts";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { hostFileWithoutStateDirectory } from "../../lib/undeclared-host-fixture.ts";
import { ROW_ORDER, WAKE_ENTRY, STUB_MODE, herdrStub } from "./stand-ins-fixture.ts";

test("work-tick: a gate that COULD NOT ASK stops the tick -- its silence is never fed forward as quiet", () => {
  const got = afterGate(GATE.CANNOT_ASK);
  assert.equal(got.deliver, false, "delivering an empty stdout from a refused read reports a quiet org");
  assert.equal(got.exit, TICK_EXIT.CANNOT_ASK);
  assert.match(String(got.why), /nothing was examined/i);
});

test("work-tick: QUIET delivers nothing and exits quiet", () => {
  assert.deepEqual(afterGate(GATE.QUIET), { deliver: false, exit: TICK_EXIT.QUIET });
});

test("work-tick: WORK delivers", () => {
  assert.equal(afterGate(GATE.WORK).deliver, true);
});

test("work-tick: PARTIAL still delivers the real orders, and says which lane went unread", () => {
  const got = afterGate(GATE.PARTIAL);
  assert.equal(got.deliver, true);
  assert.match(String(got.why), /one lane could not be read/);
});

test("work-tick: a PACED gate still delivers, says no lane could not be read; a PARTIAL one still says it", () => {
  const paced = afterGate(GATE.PACED);
  assert.equal(paced.deliver, true, "the orders the gate printed are real");
  assert.match(String(paced.why), /skipped by pacing, none refused/);
  assert.doesNotMatch(String(paced.why), /could not be read/);
  assert.notEqual(GATE.PACED, GATE.PARTIAL, "two codes, or the split is lost before the tick sees it");
  assert.match(String(afterGate(GATE.PARTIAL).why), /one lane could not be read/);
  assert.doesNotMatch(String(afterGate(GATE.PARTIAL).why), /skipped by pacing/);
});

test("work-tick: an exit code nobody documented is treated as CANNOT_ASK, never as quiet", () => {
  for (const code of [7, 129, -1]) {
    assert.equal(afterGate(code).deliver, false, `exit ${code} must not deliver`);
    assert.equal(afterGate(code).exit, TICK_EXIT.CANNOT_ASK);
  }
});

afterEach(() => forgetActivation());

/** A cycle line that FAILED: the drain lifts itself on it (#2324), so a tick given this offers a standing engineer. */
const FAILED_CYCLE = `${JSON.stringify({ role: "worker-4", row: 2131, at: 1, clean: false, why: "fixture" })}\n`;

const SESSIONS_JSON = ".agent-org/roles/sessions.json";

/**
 * Runs one tick as a process over a queue of one row order. The drain only applies where the roster marks a role `drain`, which the real file does not, so `drainedRoster` runs a copy that does; without it a ledger line is unneeded, and with it a failed cycle is the drain's own release, not a bypass of it. The `gh` stub cannot answer, so the tick's rows are unreadable, as the wiring cases below expect.
 * @param given the tick's options
 * @param given.cycles the cycle ledger text to write, or null for none
 * @param given.drainedRoster whether to run a copy whose roster marks the engineer drained
 */
function runPoolTick({ cycles = FAILED_CYCLE as string | null, drainedRoster = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "wake-pool-"));
  try {
    return runPoolTickIn(dir, { cycles, drainedRoster });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runPoolTickIn(dir: string, { cycles, drainedRoster }: { cycles: string | null; drainedRoster: boolean }) {
  const ledger = join(dir, "wake-ledger");
  if (cycles !== null) writeFileSync(sparePathsFrom(ledger).cycles, cycles);
  const { entry, env: copyEnv } = drainedRoster ? copyWakeWithDrainedRoster(join(dir, "checkout")) : { entry: WAKE_ENTRY, env: {} };
  installPoolStubs(dir);
  const order = JSON.stringify({ ...ROW_ORDER, session: "engineers" });
  const ran = spawnSync(process.execPath, [entry, `--ledger=${ledger}`, "--roster=worker-judge"], {
    input: `${order}\n`, encoding: "utf8",
    env: { ...process.env, ATOMAUT_HOST: hostFileWithoutStateDirectory(), ...copyEnv, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" },
  });
  return { ran, written: readLedgerOrEmpty(ledger) };
}

function installPoolStubs(dir: string) {
  writeFileSync(join(dir, "herdr"), herdrStub("idle").replace("product-manager", "worker-judge"));
  writeFileSync(join(dir, "gh"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(dir, "herdr"), STUB_MODE);
  chmodSync(join(dir, "gh"), STUB_MODE);
}

function readLedgerOrEmpty(ledger: string): string {
  try {
    return readFileSync(ledger, "utf8");
  } catch {
    return "";
  }
}

/**
 * Copies `wake.ts` and its local-import closure under `copyRoot`, with a `sessions.json` that marks `worker-judge` drained. The real file marks nobody, and `wake.ts` reads the roster from the project checkout with no seam, so the drain's wiring can only be driven as a process against a copy whose project is the copy. Returns the copied entry and the environment that points it at the copy.
 * @param copyRoot the directory the copy is written under
 */
function copyWakeWithDrainedRoster(copyRoot: string): { entry: string; env: Record<string, string> } {
  const copy = copyToolAndProject(WAKE_ENTRY, importClosure(WAKE_ENTRY), copyRoot);
  const sessions = JSON.parse(readFileSync(join(HOME_CHECKOUT, SESSIONS_JSON), "utf8")) as { live: Record<string, unknown>[] };
  const standing = ["worker-capture", "worker-judge", "worker-tooling"]
    .map((name) => ({ name, role: "engineer", drain: true, brief: ".agent-org/roles/engineer.md" }));
  sessions.live.splice(sessions.live.findIndex((e) => e.family !== undefined), 0, ...standing);
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  writeFileSync(join(copyRoot, SESSIONS_JSON), JSON.stringify(sessions));
  return copy;
}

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
