// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- drives `deliver`, `escalateStuck` and the tick through an injected `run` and a PATH stub for `herdr`; PATH holds nothing else, so the tick's default GitHub reader cannot be reached (and its absence is what the escalation assertions read)
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMPACT_THRESHOLD_TOKENS, MAX_DELIVERIES, SETTLE_TEST_CLOCK_ENV } from "../wake/fyi-delivery-and-limits.ts";
import { limitResetAt, sessionAllowance, unavailableReason, LIMIT_UNREADABLE_HOLD_MS } from "../wake/exit-and-limits.ts";
import { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import { deliverHandoffs as settlingDeliverHandoffs } from "../wake/session-endings.ts";
import { escalateStuck } from "../wake/merge-queue-wait.ts";
import { deliveryCounts } from "../wake/seat-reset.ts";
import { poolEngineerReason } from "../wake/ci-class-and-spares.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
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
type DeliverHandoffsCall = {
  handoffs: Parameters<typeof settlingDeliverHandoffs>[0]; agents: Parameters<typeof settlingDeliverHandoffs>[1]["agents"];
  roster: Parameters<typeof settlingDeliverHandoffs>[1]["roster"]; deps: Parameters<typeof settlingDeliverHandoffs>[2];
};
const deliver = (call: DeliverCall) =>
  settlingDeliver(call.orders, { agents: call.agents, roster: call.roster }, { ...call.deps, sleep: noSettle, contextRoot: NO_TRANSCRIPTS });
const deliverHandoffs = (call: DeliverHandoffsCall) =>
  settlingDeliverHandoffs(call.handoffs, { agents: call.agents, roster: call.roster }, { ...call.deps, sleep: noSettle, contextRoot: NO_TRANSCRIPTS });


const HOUR = 3_600_000;
const SESSION = "5f0c8e3a-1b2d-4c6e-9a7f-0123456789ab";
const OTHER = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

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
const at = (iso: string) => Date.parse(iso);

test("limitResetAt reads BOTH measured forms to the instant the allowance returns", () => {
  assert.equal(limitResetAt(SHORT, WRITTEN), RESETS, "short form, written at 22:58 London: the NEXT 8am");
  assert.equal(limitResetAt(SHORT, at("2026-09-24T02:00:00Z")), RESETS, "written before that day's 8am: the same day's");
  assert.equal(limitResetAt("You've hit your weekly limit · resets Sep 17, 8am (Europe/London)", at("2026-09-13T20:00:00Z")),
    at("2026-09-17T07:00:00Z"), "the dated form, from the Sep 17 outage");
  assert.equal(limitResetAt(SHORT, at("2026-12-10T22:00:00Z")), at("2026-12-11T08:00:00Z"), "in winter London is UTC");
  assert.equal(limitResetAt("You've hit your weekly limit · resets 3:30pm (America/New_York)", at("2026-09-24T10:00:00Z")),
    at("2026-09-24T19:30:00Z"), "another zone, and minutes");
  assert.equal(limitResetAt("You've hit your weekly limit · resets Jan 2, 8am (Europe/London)", at("2026-12-30T12:00:00Z")),
    at("2027-01-02T08:00:00Z"), "a month name that has already passed this year is next year's");
});

test("limitResetAt says null for what is not a reading, and never a wrong instant", () => {
  assert.equal(limitResetAt("resets 8am (Europe/London)", WRITTEN), null, "not the limit sentence");
  assert.equal(limitResetAt(`Here is the message: "${SHORT}" and then more`, WRITTEN), null, "a QUOTED sentence is not one");
  assert.equal(limitResetAt("You've hit your weekly limit · resets 13am (Europe/London)", WRITTEN), null, "an hour that is not one");
  assert.equal(limitResetAt("You've hit your weekly limit · resets Foo 17, 8am (Europe/London)", WRITTEN), null);
  assert.equal(limitResetAt("You've hit your weekly limit · resets 8am (Mars/Olympus)", WRITTEN), null, "a zone the host does not know");
});

function allowance(lines: string[], now: number, over: { get?: string | Error; id?: string } = {}) {
  return scratch((dir) => {
    const home = homeWith(dir, lines, over.id);
    const get = over.get ?? agentGet("worker-capture");
    const run = () => { if (get instanceof Error) throw get; return get; };
    return sessionAllowance("worker-capture", { run, home, now });
  });
}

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

test("a session whose LAST word is the limit message is limited, until the reset", () => {
  const lines = [say({ role: "user", text: "do the row", at: WRITTEN - 1000 }), say({ role: "assistant", text: SHORT, at: WRITTEN })];
  const during = allowance(lines, WRITTEN + 3 * HOUR);
  assert.deepEqual(during, { state: "limited", until: RESETS, text: SHORT }, "POSITIVE CONTROL for every `clear` below");
  assert.equal(allowance(lines, RESETS).state, "clear", "AT the reset it is no longer limited: the message on screen is stale");
  assert.equal(allowance(lines, RESETS + HOUR).state, "clear");
});

test("anything said AFTER the message means the session answered, with no clock needed", () => {
  const limited = [say({ role: "assistant", text: SHORT, at: WRITTEN })];
  assert.equal(allowance([...limited, say({ role: "assistant", text: "Row #2253 claimed.", at: WRITTEN + 1000 })], WRITTEN + 2000).state, "clear");
  assert.equal(allowance([...limited, say({ role: "user", text: "hello?", at: WRITTEN + 1000 })], WRITTEN + 2000).state, "clear",
    "a prompt in flight is a working session, which the status check already refuses");
  assert.equal(allowance([...limited, JSON.stringify({ type: "file-history-snapshot" }),
    say({ role: "assistant", text: "sub-agent chatter", at: WRITTEN + 5, extra: { isSidechain: true } })], WRITTEN + 2000).state, "limited",
    "bookkeeping and sub-agent lines are not the conversation");
});

test("a session QUOTING the sentence is not limited", () => {
  const quoted = say({ role: "assistant", text: `The overnight line was "${SHORT}" and I have fixed it.`, at: WRITTEN });
  assert.equal(allowance([quoted], WRITTEN + HOUR).state, "clear");
  const continued = say({ role: "assistant", text: `${SHORT} -- I will note that on the row and carry on.`, at: WRITTEN });
  assert.equal(allowance([continued], WRITTEN + HOUR).state, "clear", "the sentence with MORE after it is a paragraph, not the message");
  const led = say({ role: "assistant", text: `Note: ${SHORT}`, at: WRITTEN });
  assert.equal(allowance([led], WRITTEN + HOUR).state, "clear", "and with words BEFORE it");
  assert.equal(allowance([say({ role: "assistant", text: SHORT, at: WRITTEN })], WRITTEN + HOUR).state, "limited", "POSITIVE CONTROL: the bare sentence is");
});

test("the last entry is found in a transcript far longer than the tail that is read", () => {
  const filler = Array.from({ length: 400 }, (_, i) => say({ role: "assistant", text: `${"x".repeat(400)} ${i}`, at: WRITTEN - 10_000 + i }));
  assert.ok(filler.join("\n").length > 128 * 1024, "THE CONTROL: the file is bigger than the 64 KiB tail");
  assert.equal(allowance([...filler, say({ role: "assistant", text: SHORT, at: WRITTEN })], WRITTEN + HOUR).state, "limited");
});

test("a matched message with a reset that cannot be read holds the session for an hour, not for ever", () => {
  const odd = "You've hit your weekly limit · resets 8am (Mars/Olympus)";
  const lines = [say({ role: "assistant", text: odd, at: WRITTEN })];
  assert.equal(allowance(lines, WRITTEN + LIMIT_UNREADABLE_HOLD_MS - 1).state, "limited");
  assert.equal(allowance(lines, WRITTEN + LIMIT_UNREADABLE_HOLD_MS).state, "clear");
});

test("CANNOT TELL is never CLEAR: herdr, the id and the JSON that fail are `unknown`, a codex seat and a quiet one are clear", () => {
  const lines = [say({ role: "assistant", text: SHORT, at: WRITTEN })];
  const now = WRITTEN + HOUR;
  assert.equal(allowance(lines, now, { get: new Error("herdr: no such agent") }).state, "unknown");
  assert.equal(allowance(lines, now, { get: "not json" }).state, "unknown");
  assert.equal(allowance(lines, now, { get: agentGet("worker-capture", { agent_session: { value: "../../etc/passwd" } }) }).state, "unknown",
    "and nothing that is not a session id is let into a path");
  assert.equal(allowance(lines, now, { get: agentGet("reviewer-2", { agent: "codex" }) }).state, "clear",
    "a codex reviewer's allowance is another one");
  assert.equal(allowance(lines, now, { id: OTHER }).state, "clear", "no transcript for THIS session id: it has said nothing");
  assert.equal(unavailableReason("worker-capture", { run: () => { throw new Error("no"); }, home: "/nonexistent", now }), null,
    "and `unknown` reaches the deliverer as today's behaviour, not as a refusal");
});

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
    return getAt >= 0 && args[getAt - 1] === "agent" ? (states[args[getAt + 1]] ?? agentGet(args[getAt + 1])) : "";
  };
  return { run, calls, prompts: () => calls.filter((c) => c.includes("prompt") && !c.includes("/clear")) };
}

/**
 * A transcript under `$HOME/.claude/projects` that says `label`'s last turn read more than the compact threshold.
 * @param dir the home directory the transcript is written under
 * @param label the session whose last turn is recorded
 */
function overThresholdHome(dir: string, label: string): string {
  const projects = join(dir, ".claude", "projects", "p");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "t.jsonl"), `${[
    JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${label}\`, an org session in this repository.` } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5",
      usage: { input_tokens: 5, cache_read_input_tokens: COMPACT_THRESHOLD_TOKENS + 1, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ].join("\n")}\n`);
  return dir;
}

function withHome(home: string, body: () => void) {
  const realHome = process.env.HOME;
  process.env.HOME = home;
  restoreHomeAfter(realHome, body);
}

function restoreHomeAfter(realHome: string | undefined, body: () => void) {
  try {
    body();
  } finally {
    process.env.HOME = realHome;
  }
}

function assertWrappersReadNoHostTranscript() {
  assert.equal(compactSentTo(deliver, {}), false, "the wrapper's empty root: nothing to compact");
  assert.equal(compactSentTo((call) => settlingDeliver(call.orders, { agents: call.agents, roster: call.roster }, call.deps), { sleep: noSettle }), true,
    "POSITIVE CONTROL: the default root WOULD have read it, so the line above is the wrapper's doing and not an unreadable fixture");
}

function compactSentTo(send: (call: DeliverCall) => unknown, deps: DeliverCall["deps"]) {
  const herdr = herdrRun({});
  send({ orders: [orderTo("worker-2500")], agents: [{ label: "worker-2500", status: "idle" }], roster: [], deps: { run: herdr.run, record: () => {}, ...deps } });
  return herdr.calls.some((call) => call.includes("/compact"));
}

test("#3549 THE WRAPPERS DO NOT READ THE HOST'S TRANSCRIPTS: an over-threshold transcript under $HOME is not acted on, and IS when the root is the default", () => scratch((dir) =>
  withHome(overThresholdHome(dir, "worker-2500"), () => assertWrappersReadNoHostTranscript())));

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

test("a POOL order goes past a limited engineer to the next, and is refused only when all are", () => {
  const states = { "worker-4": agentGet("worker-4", { agent_session: { value: SESSION } }), "worker-6": agentGet("worker-6", { agent_session: { value: OTHER } }) };
  scratch((dir) => {
    homeWith(dir, [say({ role: "assistant", text: SHORT, at: WRITTEN })], SESSION);
    homeWith(dir, [say({ role: "assistant", text: "working", at: WRITTEN })], OTHER);
    const herdr = herdrRun(states);
    const unavailable = (label: string) => unavailableReason(label, { run: herdr.run, home: dir, now: WRITTEN + HOUR });
    const idle = [{ label: "worker-4", status: "idle" }, { label: "worker-6", status: "idle" }];
    const order = { session: "engineers", causeKey: "engineers/ready-row-unclaimed/2500", prompt: "claim #2500" };
    const ineligibleReason = poolEngineerReason(() => null, unavailable);
    const out = deliver({ orders: [order], agents: idle, roster: ["worker-4", "worker-6"], deps: { run: herdr.run, ineligibleReason, unavailable, record: () => {} } });
    assert.match(out.sent[0], /^worker-6 <- engineers\/ready-row-unclaimed\/2500/, "the limited seat is skipped, the next takes it");
    const none = deliver({ orders: [order], agents: idle.slice(0, 1), roster: ["worker-4"], deps: { run: herdr.run, ineligibleReason, unavailable, record: () => {} } });
    assert.deepEqual(none.sent, [], "POSITIVE CONTROL: with only the limited seat, nothing goes");
    assert.match(none.refused[0], /worker-4=out of usage allowance|"worker-4" is out of usage allowance/);
  });
  assert.equal(poolEngineerReason(() => "holds a row", () => "limited")("x"), "holds a row", "eligibility speaks first");
  assert.equal(poolEngineerReason(() => null, () => null)("x"), null);
});

test("an AUTHORED order to a limited session stays queued, and lands once the session answers", () => scratch((dir) => {
  const home = homeWith(dir, [say({ role: "assistant", text: SHORT, at: WRITTEN })]);
  const herdr = herdrRun({});
  const handoff = { id: "handoff/worker-2500/ab12cd34", session: "worker-2500", prompt: "Please fix the Region line", queuedAt: WRITTEN, decision: false };
  const dropped: string[][] = [];
  const attempt = (now: number) => deliverHandoffs({ handoffs: [handoff], agents: [{ label: "worker-2500", status: "idle" }], roster: [], deps: {
    run: herdr.run, queuePath: "queue", drop: (_p: string, ids: readonly string[]) => { dropped.push([...ids]); },
    now, unavailable: (label: string) => unavailableReason(label, { run: herdr.run, home, now }) } });
  const held = attempt(WRITTEN + HOUR);
  assert.deepEqual(held.ids, [], "nothing was carried, so nothing is retired from the queue");
  assert.equal(held.refused.length, 1);
  assert.deepEqual(dropped, [[]]);
  const landed = attempt(RESETS + 1000);
  assert.equal(landed.ids.length, 1, "POSITIVE CONTROL: after the reset the same order is carried");
}));

afterEach(() => forgetActivation());

/**
 * A fake code host that holds the stuck row, installed as the active one: the escalation's label lands on the world's row, and `run` is the executor's, which the fake never starts.
 * @param numbers the row numbers the fake host holds
 */
function hostHolding(...numbers: number[]) {
  const host = createFakeCodeHost();
  for (const number of numbers) host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number));
  substituteCodeHost(host);
  const run = (args: string[]): string => { throw new Error(`the fake code host acts on its own state: no gh is run for ${args.join(" ")}`); };
  return { world: host.rowsWorld, run };
}

test("escalateStuck does not label a row whose session is out of allowance, and says so on the log, not on the row", () => {
  const stuck = [`${CAUSE}: delivered 6 times and the cause is still true`];
  const { world, run } = hostHolding(2253);
  const log: string[] = [];
  const recorded: string[] = [];
  const memory = (unavailable: (label: string) => string | null) => ({ unavailable, record: (k: string) => { recorded.push(k); } });
  const labelled = escalateStuck(stuck, run, { log: (label) => log.push(label), ...memory((label) => (label === "worker-capture" ? `"${label}" is out of usage allowance until 07:00` : null)) });
  assert.deepEqual(labelled, []);
  assert.deepEqual(world.rows.get(2253)!.labels, [], "no `answer:ceo` on the row");
  assert.equal(recorded.length, 0, "and no memory of having escalated, so it can escalate once the session is back");
  assert.match(log.join(""), /^NOT ESCALATED #2253 \(worker-capture\/verdict-not-convinced\/pr-2253\/a308b8b6\) -- "worker-capture" is out of usage allowance until 07:00; a session that cannot answer is not a stuck row\n$/);

  const healthy = escalateStuck(stuck, run, { log: () => {}, ...memory(() => null) });
  assert.deepEqual(healthy, [2253], "POSITIVE CONTROL: a healthy session's stuck cause is still escalated");
  assert.deepEqual(world.rows.get(2253)!.labels, ["answer:ceo"]);
  assert.deepEqual(recorded, [CAUSE]);
});

test("a stuck cause addressed to the POOL is not asked about", () => {
  const asked: string[] = [];
  const { world, run } = hostHolding(1433);
  const labelled = escalateStuck(["engineers/ready-row-unclaimed/1433: x"], run, { log: () => {}, unavailable: (label) => { asked.push(label); return "never"; } });
  assert.equal(asked.length, 0, "`engineers` is not a session");
  assert.deepEqual(labelled, [], "and a row-less cause is skipped as before (the key names no row)");
  assert.deepEqual(world.rows.get(1433)!.labels, [], "nothing was labelled");
  const pooled = escalateStuck(["engineers/ready-row-unclaimed/row-1433: x"], run, { log: () => {}, unavailable: (label) => { asked.push(label); return "never"; } });
  assert.equal(asked.length, 0, "even when it names a row");
  assert.deepEqual(pooled, [1433], "the pool cause escalates as it always did");
  assert.deepEqual(world.rows.get(1433)!.labels, ["answer:ceo"], "and the row carries the label");
});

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
