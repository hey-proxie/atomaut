// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the whole tick at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterGate, GATE, EXIT as TICK_EXIT } from "../../work-tick-program.ts";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { ROW_ORDER, WAKE_ENTRY } from "./stand-ins-fixture.ts";
import { pathToFileURL } from "node:url";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main } from "../../wake.ts";
import assert from "node:assert/strict";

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

function readLedgerOrEmpty(ledger: string): string {
  try {
    return readFileSync(ledger, "utf8");
  } catch {
    return "";
  }
}

const idleJudgePrograms: StandIn = ({ file, args }) => {
  if (file === "gh") return { status: 1 };
  return file === "herdr" ? { stdout: args.join(" ").endsWith("workspace list") ? IDLE_JUDGE : "" } : undefined;
};

test("#2226 (4): THE TICK with a `gh` that cannot answer still offers the order", async () => {
  const directory = temporaryDirectory("wake-pool-");
  const ledger = join(directory, "wake-ledger");
  writeFileSync(sparePathsFrom(ledger).cycles, FAILED_CYCLE);
  const order = `${JSON.stringify({ ...ROW_ORDER, session: "engineers" })}\n`;
  const environment = { ATOMAUT_HOST: hostFileWithoutStateDirectory(), HOME: directory, [SETTLE_TEST_CLOCK_ENV]: "0" };
  const ran = await answeringPrograms(idleJudgePrograms, () => inProcess(asProgram(pathToFileURL(WAKE_ENTRY), [`--ledger=${ledger}`, "--roster=worker-judge"], () => main(() => order)), environment));
  const written = readLedgerOrEmpty(ledger);
  assert.match(ran.stderr, /could not read the rows "worker-judge" holds/);
  assert.match(ran.stdout, /WOKE worker-judge <- engineers\/ready-row-unclaimed\/2131/,
    "fail OPEN: an API outage must not stop the engineers being woken");
  assert.match(written, /^\d+\tengineers\/ready-row-unclaimed\/2131\tworker-judge\n$/,
    "and the ledger line NAMES THE RECIPIENT, which the causeKey alone never could");
});

const IDLE_JUDGE = '{"result":{"workspaces":[{"label":"worker-judge","agent_status":"idle"}]}}';
