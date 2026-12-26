// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- drives `deliver`, `escalateStuck` and the tick through an injected `run` and a PATH stub for `herdr`; PATH holds nothing else, so the tick's default GitHub reader cannot be reached (and its absence is what the escalation assertions read)
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { HOUR, agentGet, homeWith, scratch, CAUSE, orderTo, say } from "./wake-limited-session.test.support.ts";

afterEach(() => forgetActivation());

const WAKE_ENTRY = fileURLToPath(new URL("../../commands/wake-cli.ts", import.meta.url));
const STUB_MODE = 0o755;

/**
 * One real tick over one named order. `seed` lines are written to the ledger first (epoch ms, key).
 * The tick runs as a process, because a seam is what a deleted call goes around.
 * The host declaration is found through $ATOMAUT_HOST, and HOME is a scratch directory with none beside it.
 * @param transcript the lines of the session's transcript
 * @param seed the ledger entries written before the tick, each epoch milliseconds and a cause key
 */
function tick(transcript: string[], seed: Array<[number, string]> = []) {
  return scratch((directory) => {
    stubHerdr(directory);
    homeWith(directory, transcript);
    const ledger = join(directory, "wake-ledger");
    if (seed.length > 0) writeFileSync(ledger, seed.map(([t, k]) => `${t}\t${k}\n`).join(""));
    const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`], {
      input: `${JSON.stringify(orderTo("worker-capture"))}\n`, encoding: "utf8",
      env: { HOME: directory, PATH: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), [SETTLE_TEST_CLOCK_ENV]: "0" } });
    const prompts = existsSync(join(directory, "prompts")) ? readFileSync(join(directory, "prompts"), "utf8") : "";
    return { ...ran, ledger: existsSync(ledger) ? readFileSync(ledger, "utf8") : "", prompts };
  });
}

/**
 * `herdr` on a PATH that holds nothing else: lists `worker-capture` idle, answers `agent get`, logs every prompt.
 * The script uses `printf`, a shell builtin, because `cat` is not on a PATH that holds only this directory.
 * @param directory the scratch directory that holds the stub and receives the prompt log
 */
function stubHerdr(directory: string) {
  const list = JSON.stringify({ result: { workspaces: [{ label: "worker-capture", agent_status: "idle" }] } });
  writeFileSync(join(directory, "herdr"), "#!/bin/sh\ncase \"$*\" in\n"
    + `  *'workspace list') printf '%s' '${list}' ;;\n`
    + `  *'agent get'*) printf '%s' '${agentGet("worker-capture")}' ;;\n`
    + `  *'agent prompt'*) echo "$1 $2 $3 $4 $5 $6" >> '${directory}/prompts' ;;\n`
    + "  *) : ;;\nesac\n");
  chmodSync(join(directory, "herdr"), STUB_MODE);
}

/** A reset three days ahead, so that it is in the future whatever hour the suite runs at. */
const AHEAD = new Date(Date.now() + 3 * 24 * HOUR);
const AHEAD_LINE = `You've hit your weekly limit · resets ${AHEAD.toLocaleString("en-US", { month: "short", timeZone: "Europe/London" })} `
  + `${AHEAD.toLocaleString("en-US", { day: "numeric", timeZone: "Europe/London" })}, 8am (Europe/London)`;
const RECENT = Date.now() - 60_000;

test("THE TICK wakes a healthy session and writes its ledger line -- the control for the two below", () => {
  const ran = tick([say({ role: "assistant", text: "Row claimed.", at: RECENT })]);
  assert.match(ran.stdout, /WOKE worker-capture <- worker-capture\/verdict-not-convinced\/pr-2253\/a308b8b6/);
  assert.equal(ran.ledger.trim().split("\n").length, 1, "one delivery recorded");
  assert.match(ran.prompts, /agent prompt worker-capture/);
  assert.equal(ran.status, 0);
});

test("THE TICK sends nothing to a limited session, records nothing, and says why in one line", () => {
  const ran = tick([say({ role: "assistant", text: AHEAD_LINE, at: RECENT })]);
  assert.equal(ran.ledger, "", "no ledger entry");
  assert.equal(ran.prompts, "", "no prompt, no /clear");
  assert.equal(ran.stdout, "", "nothing woken");
  assert.match(ran.stderr, /^UNDELIVERED worker-capture\/verdict-not-convinced\/pr-2253\/a308b8b6: "worker-capture" is out of usage allowance until \d{4}-\d\d-\d\dT0[78]:00:00\.000Z \("You've hit your weekly limit/m);
  assert.equal(ran.stderr.match(/out of usage allowance/g)?.length, 1, "said once");
  assert.equal(ran.status, 1, "ATTENTION, as for any order with nowhere to go");
});

test("THE TICK does not escalate a cause that was offered six times when its session is out of allowance now", () => {
  const key = CAUSE;
  const seed: Array<[number, string]> = [85, 70, 55, 40, 30, 25].map((m) => [Date.now() - m * 60_000, key]);
  const limited = tick([say({ role: "assistant", text: AHEAD_LINE, at: RECENT })], seed);
  assert.match(limited.stderr, /STUCK worker-capture\/verdict-not-convinced\/pr-2253\/a308b8b6: delivered 6 times/, "THE CAP WAS REACHED");
  assert.match(limited.stderr, /NOT ESCALATED #2253 .* is out of usage allowance/);
  assert.doesNotMatch(limited.stderr, /ESCALATED #2253 ->|COULD NOT ESCALATE/, "and nothing tried to label the row");

  const healthy = tick([say({ role: "assistant", text: "Row claimed.", at: RECENT })], seed);
  assert.match(healthy.stderr, /COULD NOT ESCALATE #2253/, "POSITIVE CONTROL: for a healthy session the tick does try (there is no gh on this PATH)");
  assert.doesNotMatch(healthy.stderr, /NOT ESCALATED/);
});
