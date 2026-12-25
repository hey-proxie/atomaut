// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- drives `deliver`, `escalateStuck` and the tick through an injected `run` and a PATH stub for `herdr`; PATH holds nothing else, so the tick's default GitHub reader cannot be reached (and its absence is what the escalation assertions read)
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_DELIVERIES, SETTLE_TEST_CLOCK_ENV } from "../wake/fyi-delivery-and-limits.ts";
import { unavailableReason } from "../wake/exit-and-limits.ts";
import { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import { deliveryCounts } from "../wake/seat-reset.ts";
import { forgetActivation } from "../plugins/active.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";

/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
/** A transcript root that holds nothing. A per-row instance's order reads the instance's own transcripts to decide `/compact` (#2688), and the default root
 * is the host's real `~/.claude/projects` (3.5 GB on this one): seconds of reading per delivery, and a verdict that depends on who has been working on the host. */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-3549-no-transcripts");
type DeliverCall = {
  orders: Parameters<typeof settlingDeliver>[0]; agents: Parameters<typeof settlingDeliver>[1]["agents"];
  roster: Parameters<typeof settlingDeliver>[1]["roster"]; deps: Parameters<typeof settlingDeliver>[2];
};
const deliver = (call: DeliverCall) =>
  settlingDeliver(call.orders, { agents: call.agents, roster: call.roster }, { ...call.deps, sleep: noSettle, contextRoot: NO_TRANSCRIPTS });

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

const WRITTEN = Date.parse("2026-09-23T21:58:11.993Z");
const SHORT = "You've hit your weekly limit · resets 8am (Europe/London)";
const RESETS = Date.parse("2026-09-24T07:00:00Z");

const CAUSE = "worker-capture/verdict-not-convinced/pr-2253/a308b8b6";
const orderTo = (session: string, causeKey = CAUSE) => ({ session, causeKey, prompt: "PR #2253 has a Region line to correct" });

/**
 * Six ticks of the outage: the same cause offered, its counts re-read from the ledger each time. A standing seat is
 * `/clear`ed and then waits five real seconds for it to settle, so the deliveries that SUCCEED go to a per-row
 * instance (`worker-2500`), which is not cleared; the refused ones are refused before any of that.
 * @param call the fields of one outage
 * @param call.dir the scratch directory that holds the ledger
 * @param call.home the home directory the transcripts are read from
 * @param call.now the clock, in epoch milliseconds
 * @param call.seat the session label the order is offered to, "worker-capture" when none is given
 */
function outage(call: { dir: string; home: string; now: number; seat?: string }) {
  const ledger = join(call.dir, "wake-ledger");
  const herdr = herdrRun({});
  const seen = { sent: [] as string[], refused: [] as string[], stuck: [] as string[] };
  for (let tick = 0; tick < MAX_DELIVERIES + 1; tick++) {
    addOutcome(seen, offerOnce({ seat: call.seat ?? "worker-capture", home: call.home, now: call.now, ledger, run: herdr.run }));
  }
  return { ...seen, herdr, ledger: existsSync(ledger) ? readFileSync(ledger, "utf8") : "" };
}

function offerOnce({ seat, home, now, ledger, run }: { seat: string; home: string; now: number; ledger: string; run: (args: string[]) => string }) {
  const unavailable = (label: string) => unavailableReason(label, { run, home, now });
  return deliver({ orders: [orderTo(seat, `${seat}/verdict-not-convinced/pr-2253/a308b8b6`)], agents: [{ label: seat, status: "idle" }], roster: [], deps: {
    run, unavailable, counts: deliveryCounts(ledger),
    record: (key) => appendFileSync(ledger, `${now}\t${key}\n`) } });
}

function addOutcome(seen: { sent: string[]; refused: string[]; stuck: string[] }, out: { sent: string[]; refused: string[]; stuck: string[] }) {
  seen.sent.push(...out.sent);
  seen.refused.push(...out.refused);
  seen.stuck.push(...out.stuck);
}

/** A `run` that records every herdr call and answers `agent get` from `states`. */
function herdrRun(states: Record<string, string>) {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    const getAt = args.indexOf("get");
    return getAt !== -1 && args[getAt - 1] === "agent" ? (states[args[getAt + 1]] ?? agentGet(args[getAt + 1])) : "";
  };
  return { run, calls, prompts: () => calls.filter((c) => c.includes("prompt") && !c.includes("/clear")) };
}

test("SIX DELIVERIES to a HEALTHY session reach the cap -- the control the outage run is read against", () => scratch((dir) => {
  const home = homeWith(dir, [say({ role: "assistant", text: "Row claimed.", at: WRITTEN })]);
  const ran = outage({ dir, home, now: WRITTEN + HOUR, seat: "worker-2500" });
  assert.equal(ran.sent.length, MAX_DELIVERIES, "six went");
  assert.equal(ran.ledger.trim().split("\n").length, MAX_DELIVERIES, "six were counted");
  assert.equal(ran.stuck.length, 1, "and the seventh tripped the breaker");
}));

test("SIX DELIVERIES to a LIMITED session write no ledger line, trip nothing and send nothing, and each says why", () => scratch((dir) => {
  const home = homeWith(dir, [say({ role: "assistant", text: SHORT, at: WRITTEN })]);
  const ran = outage({ dir, home, now: WRITTEN + HOUR });
  assert.equal(ran.ledger, "", "zero ledger entries");
  assert.deepEqual(ran.stuck, [], "so the breaker cannot trip");
  assert.deepEqual(ran.sent, []);
  assert.equal(ran.herdr.prompts().length, 0, "and no prompt reached the pane -- not even a /clear");
  assert.equal(ran.herdr.calls.filter((c) => c.includes("/clear")).length, 0);
  assert.equal(ran.refused.length, MAX_DELIVERIES + 1, "one honest line per attempt");
  assert.match(ran.refused[0], /^worker-capture\/verdict-not-convinced\/pr-2253\/a308b8b6: "worker-capture" is out of usage allowance until 2026-09-24T07:00:00.000Z \("You've hit your weekly limit · resets 8am \(Europe\/London\)"\) -- nothing sent and nothing counted as a delivery$/);
}));

test("the limited session is offered work again once its allowance is back", () => scratch((dir) => {
  const home = homeWith(dir, [say({ role: "assistant", text: SHORT, at: WRITTEN })]);
  const ran = outage({ dir, home, now: RESETS + 60_000, seat: "worker-2500" });
  assert.equal(ran.sent.length, MAX_DELIVERIES, "a stale message does not hold the seat");
}));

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
