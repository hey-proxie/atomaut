// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every `gh`, `claude` and herdr call is an injected stub; nothing here reaches a tracker, a model or a pane.
/**
 * A served line the store already holds is not built into a wake event twice. The real apply re-reads the item, so one that gained an event after the brief was read is stale and nothing is written. The default registry test names only some classes, since pinning the whole set would make every new class edit it.
 */
import { moduleSource } from "../lib/source-reading/source-text-reads.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { after, test } from "node:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import { startedPanes } from "../packaging/started-programs/started-pane.ts";
import { leaseItem, leasePath } from "../decision-run/apply.ts";
import { loadClasses } from "../decision-run/registry.ts";
import { causeOfOrder, itemOfKey, serveByRun, serveOrdersByRun, servedByRunPathFrom } from "./serve-by-run.ts";
import type { ServeByRunDependencies, ServeOrder } from "./serve-by-run.types.ts";
import { servedWakeEvents } from "../trace/trace.ts";
import type { ExecReply, PortLog, Scenario, SeatRefusal, SeenCall, ServedByField, StubPortResult, TierAnswer, UntouchedSources } from "./serve-by-run.test.types.ts";
import type { ItemRef, TicketItem, TicketPort } from "../ticket-port/port.types.ts";
import assert from "node:assert/strict";

const ROOT = mkdtempSync(join(tmpdir(), "serve-by-run-904-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));
const caseCount = { made: 0 };
const fresh = (): string => { const directory = join(ROOT, `case-${(caseCount.made += 1)}`); mkdirSync(directory, { recursive: true }); return directory; };


const REF: ItemRef = { tracker: "github", scope: "a11ign/agent-org", id: 904 };
const NOW = Date.parse("2026-10-12T10:00:00.000Z");
const ITEM: TicketItem = {
  ref: REF, title: "A row", body: "What it is.", state: "ready", flags: [],
  relations: { blockedBy: [], parent: null, children: [], linkedChanges: [], notBefore: null, waitingFor: [] },
  events: [{ at: "2026-10-12T09:00:00.000Z", actor: "someone", kind: "item-opened" }],
};
/** An order longer than 100 bytes, so a delivery that dropped or reordered a part of it cannot go unseen. */
const ORDER_TEXT = "agent-org#904 is `ready` and carries an `answer-owed:ceo` flag: decide whether it may start, and say which of the two answers you chose and why in one sentence.";
const ORDER: ServeOrder = { session: "ceo", cause: "answer-owed", causeKey: "ceo/answer-owed/agent-org#904", prompt: ORDER_TEXT };

/** The class module's source: plain JS, which a `.ts` file may be (`registry.test.ts` does the same). Its actions name item 904, so an order for another item is no-action. */
const CLASS_SOURCE = `export default {
  cause: "answer-owed",
  schema: { type: "object", required: ["answer", "text"], properties: { answer: { type: "string" }, text: { type: "string" } } },
  allowed: ["approve", "hold"],
  buildQuestion: () => ({ text: "May it start?", default: "hold", allowed: ["approve", "hold"] }),
  actionsFor: (decision) => [
    { type: "post", item: { tracker: "github", scope: "a11ign/agent-org", id: 904 }, kind: "decision", text: decision.text },
    { type: "change", item: { tracker: "github", scope: "a11ign/agent-org", id: 904 }, change: { state: "ready" } },
  ],
};\n`;
/**
 * The registry is the authority: a seats entry for a cause no file registers runs nothing, and an empty directory holds no classes.
 * @param source the class module's source text, written as `answer-owed.ts`
 */
const classesDirectory = (source = CLASS_SOURCE): string => {
  const directory = fresh();
  writeFileSync(join(directory, "answer-owed.ts"), source);
  return directory;
};

const RUN_REPLY = JSON.stringify({ structured_output: { answer: "approve", text: "It may start." }, session_id: "run-abc", total_cost_usd: 0.01,
  usage: { cache_read_input_tokens: 10, cache_creation_input_tokens: 5 } });
const execReplying = (stdout: string, exitCode = 0): ExecReply => {
  const calls: string[][] = [];
  return { calls, exec: async (argv) => { calls.push([...argv]); return { exitCode, stdout, timedOut: false }; } };
};


const noSettle = () => {};
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-904-no-transcripts");
const FAKE_HEAD = "d".repeat(40);
const FAKE_CHECKOUT = { git: () => `${FAKE_HEAD}\n`, exists: () => true, link: () => null, root: "/fake-reviews", repoRoot: "/fake-primary" };
const DELIVERED_AT = 1_791_000_000_000;


test("POSITIVE CONTROL: a class set to `run` is served, the seat is NOT prompted, and the trace line carries servedBy run and the run id", async () => {
  const ticked = await tick();
  const record = ticked.served.get(ORDER.causeKey);
  assert.ok(record, `the order is served: ${ticked.said.join(" | ")}`);
  assert.deepEqual({ ...record }, { servedBy: "run", at: NOW, session: "ceo", cause: "answer-owed", causeKey: ORDER.causeKey, runId: "run-abc", tier: "haiku", outcome: "wrote" });
  assert.equal(ticked.exec.calls.length, 1, "the run was started once");
  assert.equal(ticked.exec.calls[0][ticked.exec.calls[0].indexOf("--model") + 1], "haiku", "at the default tier: the class has no tier question");
  assert.deepEqual(ticked.log.posts, [{ role: "ceo", runId: "run-abc", kind: "decision", text: "It may start." }]);
  assert.deepEqual(ticked.log.changes, [{ state: "ready" }]);
  assert.deepEqual(ticked.rec.ordered("ceo"), []);
  assert.deepEqual(ticked.recorded, [ORDER.causeKey]);
  assert.ok(ticked.result.sent.some((line) => line.includes("SERVED BY RUN run-abc")), ticked.result.sent.join("\n"));
  assert.equal(existsSync(leasePath(ticked.stateDir, REF)), false, "the lease is released");
  const lines = readFileSync(servedByRunPathFrom(ticked.ledgerPath), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines, [record]);
  const events = servedWakeEvents({ files: [servedByRunPathFrom(ticked.ledgerPath)], held: new Map() });
  assert.deepEqual(events.failed, []);
  assert.equal(events.events.length, 1);
  assert.deepEqual({ kind: events.events[0].kind, session: events.events[0].session, outcome: events.events[0].outcome, runId: events.events[0].runId, causeKey: events.events[0].causeKey, servedBy: (events.events[0] as ServedByField).servedBy },
    { kind: "wake", session: "ceo", outcome: "wrote", runId: "run-abc", causeKey: ORDER.causeKey, servedBy: "run" });
  const held = new Map([[events.events[0].id, 0]]);
  assert.deepEqual(servedWakeEvents({ files: [servedByRunPathFrom(ticked.ledgerPath)], held }).events, []);
});

test("POSITIVE CONTROL: the executor is called once with the brief on stdin and the tier question's pick starts the run at Sonnet", async () => {
  const stateDirectory = fresh();
  const projectDirectory = fresh();
  mkdirSync(join(projectDirectory, ".agent-org"));
  writeFileSync(join(projectDirectory, ".agent-org", "seats.json"), JSON.stringify({ "answer-owed": "run" }));
  const withTier = CLASS_SOURCE.replace("actionsFor:", "tierQuestion: () => ({ text: \"Which tier?\", default: \"haiku\", allowed: [\"haiku\", \"sonnet\"] }),\n  actionsFor:");
  const seen: SeenCall[] = [];
  const { port } = stubPort();
  const asked: string[] = [];
  const served = await serveOrdersByRun([ORDER], {accountPause: null, 
    ledgerPath: join(stateDirectory, "wake-ledger"), projectDir: projectDirectory, gh: () => "", scopeOf: () => "a11ign/agent-org", roleBrief: () => "# ceo",
    classesDir: classesDirectory(withTier), port: () => port, now: () => NOW, decisionDeps: { host: {} },
    exec: async (argv, options) => { seen.push({ argv, stdin: options.stdin }); return { exitCode: 0, stdout: RUN_REPLY, timedOut: false }; },
    decide: async (_use, { questions }) => {
      asked.push(Object.keys(questions).join(","));
      return { use: "model-routing", via: "jev", fellBack: false, answers: { tier: { value: "sonnet", confidence: 0.99, fellBack: false } } };
    },
  });
  assert.equal(served.get(ORDER.causeKey)?.tier, "sonnet");
  assert.deepEqual(asked, ["tier"]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].argv[seen[0].argv.indexOf("--model") + 1], "sonnet");
  assert.match(seen[0].stdin, /May it start\?/);
});

const run = async (answer: TierAnswer) => {
  const projectDirectory = fresh();
  mkdirSync(join(projectDirectory, ".agent-org"));
  writeFileSync(join(projectDirectory, ".agent-org", "seats.json"), JSON.stringify({ "answer-owed": "run" }));
  const { port } = stubPort();
  const withTier = CLASS_SOURCE.replace("actionsFor:", "tierQuestion: () => ({ text: \"t\", default: \"haiku\", allowed: [\"haiku\", \"sonnet\"] }),\n  actionsFor:");
  const served = await serveOrdersByRun([ORDER], {accountPause: null, 
    ledgerPath: join(fresh(), "wake-ledger"), projectDir: projectDirectory, gh: () => "", scopeOf: () => "a11ign/agent-org", roleBrief: () => "# ceo", classesDir: classesDirectory(withTier),
    port: () => port, now: () => NOW, decisionDeps: { host: {} }, exec: execReplying(RUN_REPLY).exec,
    decide: async () => ({ use: "model-routing", via: "jev", fellBack: answer.fellBack, answers: { tier: answer } }),
  });
  return served.get(ORDER.causeKey)?.tier;
};

test("a tier answer under the provider's floor starts the run at Sonnet and a provider that was never reached starts it at Haiku", async () => {
  assert.equal(await run({ value: "haiku", fellBack: true, asked: "sonnet" }), "sonnet", "answered under the floor: low confidence asks the larger model");
  assert.equal(await run({ value: "haiku", fellBack: true }), "haiku", "never asked: the class's default");
  assert.equal(await run({ value: "haiku", fellBack: false }), "haiku");
});


test("NEGATIVE CONTROL: the class on `seat` is byte-identical to the delivery with no seam, and the run is never started", async () => {
  const before = baseline();
  assert.equal(before.typed.length, 1);
  assert.ok(Buffer.byteLength(ORDER_TEXT, "utf8") > 100, "the pinned order is longer than 100 bytes");
  assert.ok(before.typed[0].includes(ORDER_TEXT), "the order text is typed whole");
  for (const [name, seats] of [["seat", JSON.stringify({ "answer-owed": "seat" })], ["no file", null], ["malformed", "{ not json"], ["empty", "{}"]] as const) {
    await assertSeatLeavesDeliveryUnchanged({ name, seats, before });
  }
});

async function assertSeatLeavesDeliveryUnchanged({ name, seats, before }: { name: string; seats: string | null; before: ReturnType<typeof baseline> }) {
  const ticked = await tick({ seats });
  assert.equal(ticked.served.size, 0, name);
  assert.equal(ticked.log.posts.length + ticked.log.changes.length, 0, `${name}: nothing was written`);
  assert.deepEqual(ticked.rec.calls, before.calls, `${name}: every herdr call is the one the seam-less delivery makes`);
  assert.deepEqual(ticked.rec.ordered("ceo"), before.typed, name);
  assert.deepEqual(ticked.recorded, before.recorded, name);
  assert.deepEqual(ticked.result.sent, before.sent, name);
  assert.equal(Buffer.byteLength(ticked.rec.ordered("ceo")[0], "utf8"), Buffer.byteLength(before.typed[0], "utf8"), `${name}: the flag-off order's byte length`);
  assert.equal(existsSync(servedByRunPathFrom(ticked.ledgerPath)), false, `${name}: no served-by-run line`);
}

test("NEGATIVE CONTROL: serveByRun itself reads `seat` for a class the file does not set to `run`, before it leases, reads or runs anything", async () => {
  const classes = await loadClasses(classesDirectory());
  for (const [name, seats] of [["seat", JSON.stringify({ "answer-owed": "seat" })], ["other value", JSON.stringify({ "answer-owed": "sometimes" })], ["not named", "{}"]] as const) {
    await assertRunRefusesSeatMode({ name, seats, classes });
  }
});

async function assertRunRefusesSeatMode({ name, seats, classes }: SeatRefusal) {
  const directory = fresh();
  const stateDirectory = fresh();
  writeFileSync(join(directory, "seats.json"), seats);
  const { port, log } = stubPort();
  const replying = execReplying(RUN_REPLY);
  const result = await serveByRun(ORDER, {
    classes, seats: { path: join(directory, "seats.json"), diagnostic: () => {} }, itemOf: () => REF, port: () => port, run: { exec: replying.exec, cwd: directory },
    stateDir: stateDirectory, roleExcerpt: () => "# ceo", now: () => NOW,
  });
  assert.deepEqual(result, { outcome: "fallback", reason: "seat-mode" }, name);
  assert.equal(replying.calls.length, 0, `${name}: no run was started`);
  assert.equal(existsSync(leasePath(stateDirectory, REF)), false, `${name}: no lease was taken`);
  assert.deepEqual(log, { posts: [], changes: [] }, name);
}

test("NEGATIVE CONTROL: a `serve` that is absent and one that answers null are the same delivery", () => {
  const without = recorder();
  const withNull = recorder();
  const serveAbsent = deliverWith([ORDER], { run: without.run });
  const serveNull = deliverWith([ORDER], { run: withNull.run, serve: () => null });
  assert.deepEqual(withNull.calls, without.calls);
  assert.deepEqual(serveNull, serveAbsent);
});

/**
 * A fallback: the reason it names, nothing written, and the seat IS prompted with the original order, exactly as the seam-less delivery prompts it.
 * @param name the case's name, for the messages
 * @param scenario the overrides the tick runs with
 * @param reason the fallback reason the run must say
 */
async function assertFalls(name: string, scenario: Scenario, reason: RegExp) {
  const before = baseline();
  const ticked = await tick(scenario);
  assert.equal(ticked.served.size, 0, `${name}: not served`);
  assert.ok(ticked.said.some((line) => reason.test(line)), `${name}: the fallback says why (${reason}): ${ticked.said.join(" | ")}`);
  assert.deepEqual(ticked.log.posts, [], `${name}: no decision was posted`);
  assert.deepEqual(ticked.log.changes, [], `${name}: nothing was changed`);
  assert.deepEqual(ticked.rec.ordered("ceo"), before.typed, `${name}: the seat is prompted with the original order`);
  assert.ok(ticked.rec.ordered("ceo")[0].includes(ORDER_TEXT), `${name}: the order text is typed whole`);
  assert.deepEqual(ticked.recorded, before.recorded, name);
  assert.equal(existsSync(servedByRunPathFrom(ticked.ledgerPath)), false, `${name}: no served-by-run line`);
  return ticked;
}

/** What the seat is sent when nothing is served: the order, through `deliver`, with no seam at all. */
function baseline() {
  const rec = recorder();
  const recorded: string[] = [];
  const result = deliverWith([ORDER], { run: rec.run, record: (key) => { recorded.push(key); } });
  return { typed: rec.ordered("ceo"), calls: rec.calls, recorded, sent: result.sent };
}
function deliverWith(orders: ServeOrder[], dependencies: Partial<Parameters<typeof settlingDeliver>[2]>) {
  return settlingDeliver(orders as never, { agents: [{ label: "ceo", status: "idle" }], roster: ["ceo"] }, { contextRoot: NO_TRANSCRIPTS, checkout: FAKE_CHECKOUT, now: () => DELIVERED_AT, ...dependencies, sleep: noSettle });
}

function recorder() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    return pane(arguments_) ?? "{}";
  };
  const prompts = () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt");
  return { run, calls, ordered: (label: string) => prompts().filter((c) => c[4] === label && c[5] !== "/clear").map((c) => c[5]) };
}

/**
 * One tick: the seats file, the registry, the stubs, `serveOrdersByRun`, and then `deliver` with the map it returned. Each delivery is recorded, so the gate does not derive the cause again for the wake window.
 * @param scenario the overrides this tick runs with
 */
async function tick(scenario: Scenario = {}) {
  const orders: ServeOrder[] = [ORDER];
  const projectDirectory = fresh();
  const stateDirectory = fresh();
  if (scenario.seats !== null) {
    mkdirSync(join(projectDirectory, ".agent-org"));
    writeFileSync(join(projectDirectory, ".agent-org", "seats.json"), scenario.seats ?? JSON.stringify({ "answer-owed": "run" }));
  }
  if (scenario.heldBy !== undefined) leaseItem(stateDirectory, REF, { runId: scenario.heldBy, nowMs: NOW });
  const { port, log } = stubPort(scenario.item === undefined ? ITEM : scenario.item);
  const replying = execReplying(RUN_REPLY);
  const said: string[] = [];
  const ledgerPath = join(stateDirectory, "wake-ledger");
  const served = await serveOrdersByRun(orders, {accountPause: null, 
    ledgerPath, projectDir: projectDirectory, gh: () => { throw new Error("no gh in this test"); }, scopeOf: () => "a11ign/agent-org", roleBrief: () => "# ceo\nYou decide.",
    classesDir: scenario.classes ?? classesDirectory(), port: () => port, exec: scenario.exec ?? replying.exec, apply: scenario.apply, now: () => NOW,
    decisionDeps: { host: {} }, diagnostic: (line) => { said.push(line); },
  });
  const rec = recorder();
  const recorded: string[] = [];
  const result = deliverWith(orders, { run: rec.run, record: (key) => { recorded.push(key); }, serve: (order) => served.get(order.causeKey) ?? null });
  return { served, said, log, exec: replying, rec, recorded, result, stateDir: stateDirectory, ledgerPath };
}

function stubPort(item: TicketItem | null = ITEM): StubPortResult {
  const log: PortLog = { posts: [], changes: [] };
  const port = {
    readItem: () => item,
    postDecision: (_ref: ItemRef, decision: unknown) => { log.posts.push(decision); return "comment-1"; },
    changeState: (_ref: ItemRef, change: unknown) => { log.changes.push(change); return true; },
  } as unknown as TicketPort;
  return { port, log };
}

test("NEGATIVE CONTROL: a runDecision failure falls back and the seat is prompted", async () => {
  await assertFalls("exit-nonzero", { exec: execReplying("", 1).exec }, /run:exit-nonzero/);
  await assertFalls("unparseable", { exec: execReplying("not json").exec }, /run:unparseable/);
  await assertFalls("schema-mismatch", { exec: execReplying(JSON.stringify({ structured_output: { answer: 3 }, session_id: "r" })).exec }, /run:schema-mismatch/);
  await assertFalls("timeout", { exec: async () => ({ exitCode: 0, stdout: "", timedOut: true }) }, /run:timeout/);
  await assertFalls("exec rejects", { exec: async () => { throw new Error("spawn claude ENOENT"); } }, /run:exit-nonzero/);
});

test("NEGATIVE CONTROL: a stale apply falls back and the seat is prompted", async () => {
  const moved: TicketItem = { ...ITEM, events: [...ITEM.events, { at: "2026-10-12T10:00:01.000Z", actor: "someone", kind: "flag-added" }] };
  const ticked = await assertFalls("stale (real apply)", { item: moved, apply: undefined }, /apply:stale/);
  assert.equal(ticked.exec.calls.length, 1, "the run answered, and the apply's re-read is what found the item had moved");
  await assertFalls("stale (injected apply)", { apply: () => ({ outcome: "stale", newestAt: "2026-10-12T10:00:01.000Z" }) }, /apply:stale/);
  await assertFalls("unreadable apply", { apply: () => ({ outcome: "unreadable" }) }, /apply:unreadable/);
  await assertFalls("refused apply", { apply: () => ({ outcome: "refused", answer: "x", allowed: ["approve"] }) }, /apply:refused/);
});

test("NEGATIVE CONTROL: a held lease falls back and the seat is prompted, and the holder's lease is left alone", async () => {
  const ticked = await assertFalls("held", { heldBy: "another-run" }, /lease-held/);
  assert.equal(existsSync(leasePath(ticked.stateDir, REF)), true, "another run's lease is not released by this one");
  const leaseFile = leasePath(ticked.stateDir, REF);
  assert.equal(JSON.parse(readFileSync(leaseFile, "utf8")).runId, "another-run");
});

test("NEGATIVE CONTROL: a class absent from the registry falls back and the seat is prompted", async () => {
  const ticked = await tick({ classes: fresh() });
  assert.equal(ticked.served.size, 0);
  assert.deepEqual(ticked.rec.ordered("ceo"), baseline().typed);
  const { port } = stubPort();
  const result = await serveByRun(ORDER, {
    classes: new Map(), seats: { path: join(fresh(), "seats.json") }, itemOf: () => REF, port: () => port, run: { exec: execReplying(RUN_REPLY).exec, cwd: fresh() },
    stateDir: fresh(), roleExcerpt: () => "x",
  });
  assert.deepEqual(result, { outcome: "fallback", reason: "no-class" });
});

test("NEGATIVE CONTROL: an item that cannot be read, a role brief that cannot be read and an order that names no item each fall back", async () => {
  await assertFalls("unreadable item", { item: null }, /unreadable/);
  const base = await tick();
  assert.ok(base.served.has(ORDER.causeKey), "the same fixture IS served when each of those is readable");
  const { port } = stubPort();
  const classes = await loadClasses(classesDirectory());
  const directory = fresh();
  writeFileSync(join(directory, "seats.json"), JSON.stringify({ "answer-owed": "run" }));
  const dependencies = (over: Partial<ServeByRunDependencies>): ServeByRunDependencies => ({
    classes, seats: { path: join(directory, "seats.json") }, itemOf: () => REF, port: () => port, run: { exec: execReplying(RUN_REPLY).exec, cwd: directory },
    stateDir: fresh(), roleExcerpt: () => "# ceo", now: () => NOW, ...over,
  });
  assert.deepEqual(await serveByRun(ORDER, dependencies({ roleExcerpt: () => null })), { outcome: "fallback", reason: "no-brief-parts" });
  assert.deepEqual(await serveByRun(ORDER, dependencies({ itemOf: () => null })), { outcome: "fallback", reason: "no-item" });
  const positive = await serveByRun(ORDER, dependencies({}));
  assert.equal(positive.outcome, "served", "the positive control of this case");
});

test("NEGATIVE CONTROL: an answer the class turns into no post, or into several, is the seat's", async () => {
  const noPost = CLASS_SOURCE.replace(/actionsFor: [\s\S]*\],\n\};/, "actionsFor: () => [],\n};");
  await assertFalls("no action", { classes: classesDirectory(noPost) }, /no-action/);
  const elsewhere = CLASS_SOURCE.replace('id: 904 }, kind', 'id: 7 }, kind');
  await assertFalls("another item", { classes: classesDirectory(elsewhere) }, /no-action/);
  const noAnswer = CLASS_SOURCE.replace('required: ["answer", "text"]', 'required: ["text"]');
  const { port } = stubPort();
  const classes = await loadClasses(classesDirectory(noAnswer));
  const directory = fresh();
  writeFileSync(join(directory, "seats.json"), JSON.stringify({ "answer-owed": "run" }));
  const result = await serveByRun(ORDER, {
    classes, seats: { path: join(directory, "seats.json") }, itemOf: () => REF, port: () => port, stateDir: fresh(), roleExcerpt: () => "x", now: () => NOW,
    run: { exec: execReplying(JSON.stringify({ structured_output: { text: "no answer given" }, session_id: "r" })).exec, cwd: directory },
  });
  assert.deepEqual(result, { outcome: "fallback", reason: "no-answer" });
});

test("NEGATIVE CONTROL: a tick starts at most `maxRuns` runs and the rest fall back to their seats", async () => {
  const projectDirectory = fresh();
  mkdirSync(join(projectDirectory, ".agent-org"));
  writeFileSync(join(projectDirectory, ".agent-org", "seats.json"), JSON.stringify({ "answer-owed": "run" }));
  const orders: ServeOrder[] = [904, 905, 906].map((n) => ({ ...ORDER, causeKey: `ceo/answer-owed/agent-org#${n}` }));
  const said: string[] = [];
  const { port } = stubPort();
  const served = await serveOrdersByRun(orders, {accountPause: null, 
    ledgerPath: join(fresh(), "wake-ledger"), projectDir: projectDirectory, gh: () => "", scopeOf: () => "a11ign/agent-org", roleBrief: () => "# ceo", classesDir: classesDirectory(), port: () => port,
    exec: execReplying(RUN_REPLY).exec, now: () => NOW, decisionDeps: { host: {} }, maxRuns: 2, diagnostic: (line) => { said.push(line); },
  });
  assert.ok(said.some((line) => /agent-org#906.*run-cap/.test(line)), said.join("\n"));
  assert.ok(said.every((line) => !/agent-org#904.*falls back/.test(line)));
  assert.deepEqual(served.keys().toArray(), ["ceo/answer-owed/agent-org#904"]);
});

const scopes = (key: string): string | null => (key === "" ? "a11ign/a11ign" : (key === "agent-org" ? "a11ign/agent-org" : null));

test("the order's cause and item are read from its key, and a tracker the project does not declare names no item", () => {
  assert.equal(causeOfOrder({ causeKey: "ceo/answer-owed/904" }), "answer-owed");
  assert.equal(causeOfOrder({ causeKey: "ceo/answer-owed/904", cause: "other" }), "other");
  assert.deepEqual(itemOfKey({ causeKey: "ceo/answer-owed/904" }, scopes), { tracker: "github", scope: "a11ign/a11ign", id: 904 });
  assert.deepEqual(itemOfKey({ causeKey: "ceo/answer-owed/agent-org#904" }, scopes), { tracker: "github", scope: "a11ign/agent-org", id: 904 });
  assert.equal(itemOfKey({ causeKey: "ceo/answer-owed/elsewhere#904" }, scopes), null);
  assert.equal(itemOfKey({ causeKey: "ceo/answer-owed/chairman" }, scopes), null);
});


const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/** `src/acceptance-commands/`, the directory that stays beside the moved module: the module's text is `src/specs/acceptance-commands.ts` and its siblings. */
const acceptanceFolderText = (): string => readdirSync(new URL("../acceptance-commands/", import.meta.url), { recursive: true, encoding: "utf8" })
  .filter((entry) => entry.endsWith(".ts") && !entry.endsWith(".test.ts")).toSorted(compareCodeUnits).map((entry) => read(`../acceptance-commands/${entry}`)).join("\n");
const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf8");

/**
 * The text of each rule that must not change, as source text: a function from its signature to its closing brace, a binding or a constant as its line.
 * @param sources the source texts the rules are read from
 * @param sources.wake the text of `wake.ts`
 * @param sources.runnerRule the text of `row-claim/runner-rule.ts`
 * @param sources.workGate the text of `work-gate/vocabulary.ts`
 * @param sources.acceptance the text of `acceptance-commands.ts`
 */
function untouched(sources: UntouchedSources): Record<string, string> {
  const { runnerRule } = sources;
  return {
    laneReason: sha(functionText(runnerRule, "export function laneReason(")),
    reservingOwners: sha(functionText(runnerRule, "function reservingOwners(")),
    ROUTED_TO: sha(/^export const ROUTED_TO = .*;$/m.exec(sources.workGate)?.[0] ?? ""),
    "FLEET_LAB_PATTERNS binding": sha(/^(?:export )?const \{ patterns: FLEET_LAB_PATTERNS.*$/m.exec(sources.acceptance)?.[0] ?? ""),
    SPAWN_CAUSES: sha(/^export const SPAWN_CAUSES = .*;$/m.exec(sources.wake)?.[0] ?? ""),
  };
}

/** The text of the top-level function of `source` that starts with `head`, or an empty string when it has none. PURE. */
function functionText(source: string, head: string): string {
  const start = source.indexOf(head);
  return start === -1 ? "" : source.slice(start, source.indexOf("\n}\n", start) + 3);
}

/**
 * Each digest is the sha256 of the text `untouched` names, read from origin/main. `laneReason` is re-read after its filtering of owners moved into
 * `reservingOwners`, to clear the long-function report: what it refuses and the words it refuses with are unchanged. `reservingOwners` is pinned beside it, since it holds the half of the rule that says who.
 */
const PINNED = {
  laneReason: "07c0c69c09331b4467d4532c08f59bf45da6f512bc8be983706e0d68c09135b9",
  reservingOwners: "0211bb84e7e1a2d09f9520a5ae868c8dc4f815f2f6ea13fd3b030409e7eedbaa",
  ROUTED_TO: "753541140a11e726955715640e10f9a0f987469424f4b5bd2b9ce5fbd60f5293",
  "FLEET_LAB_PATTERNS binding": "b948efc4ede89a2f8cf88d209aceeef1379f062b278d7a2e79143f85b7953904",
  SPAWN_CAUSES: "4969388bde3d614cbe4374d220ac2a9d62a30b84916dea2b1bc9cc2901f04e48",
};

test("laneReason, ROUTED_TO, FLEET_LAB_PATTERNS and SPAWN_CAUSES are byte-identical to origin/main; an edited fixture fails each check", () => {
  const sources = { wake: moduleSource("wake.ts"), runnerRule: read("../row-claim/runner-rule.ts"), workGate: read("../work-gate/vocabulary.ts"), acceptance: moduleSource("specs/acceptance-commands.ts") + "\n" + acceptanceFolderText() };
  assert.deepEqual(untouched(sources), PINNED);
  const lane = untouched({ ...sources, runnerRule: sources.runnerRule.replace("export function laneReason(", "export function laneReason(/* edited */ ") });
  assert.notEqual(lane.laneReason, PINNED.laneReason);
  assert.equal(lane.ROUTED_TO, PINNED.ROUTED_TO);
  const owners = untouched({ ...sources, runnerRule: sources.runnerRule.replace('owner !== "any" && ', "") });
  assert.notEqual(owners.reservingOwners, PINNED.reservingOwners, "an edit to who holds a lane is seen too");
  const routed = untouched({ ...sources, workGate: sources.workGate.replace('Object.freeze(["orchestrator"])', 'Object.freeze(["orchestrator", "ceo"])') });
  assert.notEqual(routed.ROUTED_TO, PINNED.ROUTED_TO);
  assert.equal(routed.laneReason, PINNED.laneReason);
  const rebound = untouched({ ...sources, acceptance: sources.acceptance.replace("resourcePatternsFrom(RESOURCES);", "resourcePatternsFrom([]);") });
  assert.notEqual(rebound["FLEET_LAB_PATTERNS binding"], PINNED["FLEET_LAB_PATTERNS binding"]);
  const spawn = untouched({ ...sources, wake: sources.wake.replace('Object.freeze(["ready-row-unclaimed"])', 'Object.freeze(["ready-row-unclaimed", "answer-owed"])') });
  assert.notEqual(spawn.SPAWN_CAUSES, PINNED.SPAWN_CAUSES);
  const mine = read("./serve-by-run.ts");
  assert.ok(!/(?:const|function|let|var)\s+(?:laneReason|ROUTED_TO|FLEET_LAB_PATTERNS|SPAWN_CAUSES)\b/.test(mine));
  assert.ok(/(?:const|function)\s+ROUTED_TO\b/.test("const ROUTED_TO = 1;"), "the marker recognises a declaration it is looking for");
});

test("the default class registry holds the classes that ship as files (agent-org#905, #907, #909, #910, #911), and a class is switched on by the seats file, never by existing", async () => {
  const { CLASSES_DIR } = await import("./serve-by-run.ts");
  const classes = await loadClasses(CLASSES_DIR);
  const causes = new Set(classes.keys());
  for (const known of ["answer-owed", "ready-queue-empty", "ready-rows-untiered", "row-off-board", "unclaimed-blocker-cleared"]) assert.ok(causes.has(known), `${known} ships as a file`);
});

