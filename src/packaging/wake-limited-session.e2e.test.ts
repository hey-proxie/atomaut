// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- drives `deliver`, `escalateStuck` and the tick through an injected `run` and a PATH stub for `herdr`; PATH holds nothing else, so the tick's default GitHub reader cannot be reached (and its absence is what the escalation assertions read)
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SETTLE_TEST_CLOCK_ENV } from "../wake/fyi-delivery-and-limits.ts";
import { forgetActivation } from "../plugins/active.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";

const HOUR = 3_600_000;
const SESSION = "5f0c8e3a-1b2d-4c6e-9a7f-0123456789ab";

const say = ({ role, text, at, extra = {} }: { role: "assistant" | "user"; text: string; at: number; extra?: object }) => JSON.stringify(
  { type: role, timestamp: new Date(at).toISOString(), message: { role, content: role === "user" ? text : [{ type: "text", text }] }, ...extra });

/**
 * `herdr agent get` for one session, as the real CLI shapes it.
 * @param label the session's name in the pane
 * @param over fields that replace the defaults of the agent
 */
const agentGet = (label: string, over: object = {}) => JSON.stringify({ result: { agent: {
  agent: "claude", agent_session: { kind: "id", value: SESSION }, agent_status: "idle", name: label, ...over } } });

const CAUSE = "worker-capture/verdict-not-convinced/pr-2253/a308b8b6";
const orderTo = (session: string, causeKey = CAUSE) => ({ session, causeKey, prompt: "PR #2253 has a Region line to correct" });

afterEach(() => forgetActivation());

const WAKE_ENTRY = fileURLToPath(new URL("../wake.ts", import.meta.url));
const STUB_MODE = 0o755;

/**
 * One real tick over one named order. `seed` lines are written to the ledger first (epoch ms, key).
 * The tick runs as a process, because a seam is what a deleted call goes around.
 * The host declaration is found through $ATOMAUT_HOST, and HOME is a scratch dir with none beside it.
 * @param transcript the lines of the session's transcript
 * @param seed the ledger entries written before the tick, each epoch milliseconds and a cause key
 */
function tick(transcript: string[], seed: Array<[number, string]> = []) {
  return scratch((dir) => {
    stubHerdr(dir);
    homeWith(dir, transcript);
    const ledger = join(dir, "wake-ledger");
    if (seed.length > 0) writeFileSync(ledger, seed.map(([t, k]) => `${t}\t${k}\n`).join(""));
    const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`], {
      input: `${JSON.stringify(orderTo("worker-capture"))}\n`, encoding: "utf8",
      env: { HOME: dir, PATH: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), [SETTLE_TEST_CLOCK_ENV]: "0" } });
    const prompts = existsSync(join(dir, "prompts")) ? readFileSync(join(dir, "prompts"), "utf8") : "";
    return { ...ran, ledger: existsSync(ledger) ? readFileSync(ledger, "utf8") : "", prompts };
  });
}

/**
 * `herdr` on a PATH that holds nothing else: lists `worker-capture` idle, answers `agent get`, logs every prompt.
 * The script uses `printf`, a shell builtin, because `cat` is not on a PATH that holds only this directory.
 * @param dir the scratch directory that holds the stub and receives the prompt log
 */
function stubHerdr(dir: string) {
  const list = JSON.stringify({ result: { workspaces: [{ label: "worker-capture", agent_status: "idle" }] } });
  writeFileSync(join(dir, "herdr"), "#!/bin/sh\ncase \"$*\" in\n"
    + `  *'workspace list') printf '%s' '${list}' ;;\n`
    + `  *'agent get'*) printf '%s' '${agentGet("worker-capture")}' ;;\n`
    + `  *'agent prompt'*) echo "$1 $2 $3 $4 $5 $6" >> '${dir}/prompts' ;;\n`
    + "  *) : ;;\nesac\n");
  chmodSync(join(dir, "herdr"), STUB_MODE);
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

/**
 * A home directory whose `.claude/projects/<dir>/<id>.jsonl` holds these lines.
 * @param dir the scratch directory that becomes the home
 * @param lines the transcript lines, one entry each
 * @param id the session id that names the transcript file
 */
function homeWith(dir: string, lines: string[], id = SESSION) {
  const project = join(dir, ".claude", "projects", "-home-agent-repos-a11y-witness");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${id}.jsonl`), `${lines.join("\n")}\n`);
  return dir;
}

function scratch<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "limited-session-"));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
