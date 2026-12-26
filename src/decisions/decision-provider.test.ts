/**
 * The tests use a fake fetch, a fake key reader and a temp directory only, so they reach no network and no real key.
 * The decision's outcome closes its own request, not the earliest open one. A request with no id is counted and never paired with an outcome.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here calls `gh`; every dependency is injected
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { AnsweredDecision, DecisionDependencies, FetchCall, LoggedOutcome, ProviderReply, Question, RigOptions } from "./decision-provider.types.ts";
import { decide, decisionLogPathFrom, decisionsIn, decisionSwitchesPath, MAX_STATE_BYTES, OUTCOME_ASKED, recordOutcome } from "./decision-provider.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { freshState, triageOrder } from "../routes/triage-provider.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";

const FAKE_KEY = "tsk-FAKE-0123456789-do-not-print";
const KEY_PATH = "/fake/typesafe/key";
const SECRET_STATE = "SECRET-STATE-VALUE-never-logged";
const SECRET_FILE_TEXT = "SECRET-FILE-TEXT-never-echoed";
const HOST = JSON.stringify({
  schema: 1, home: "/h", binDir: "/h/bin", primary: "a", projects: [{ id: "a", checkout: "/h/a" }],
  gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] },
});
const withTriage = (triage?: unknown) => parseHostConfig(triage === undefined ? HOST : JSON.stringify({ ...JSON.parse(HOST), triage }));
const JEV = { provider: "jev", keyPath: KEY_PATH, minConfidence: 0.9 };

const LEVELS = ["tiny", "small", "medium", "large", "huge"] as const;
const QUESTIONS: Record<string, Question> = {
  tier: { type: "choice", instructions: "Which tier?", criteria: { haiku: "mechanical", sonnet: "judgment" }, fallback: "sonnet" },
  size: { type: "score", instructions: "How big?", levels: LEVELS, fallback: 3 },
};
const STATE = { row: 4628, title: SECRET_STATE };
/**
 * The API's own shape for a score: the level's POSITION from zero, fractional (`0.04` for level 0), so `size[0]` is the 1-based level and what is sent back is `level - 1 + 0.04`.
 * @param level the score's level, from 1 to 5
 */
const positionOf = (level: number): number => level - 1 + 0.04;
const reply = (tier: [string, number], size: [number, number]) => ({
  answers: { tier: { type: "choice", choice: tier[0], probabilities: {}, confidence: tier[1] }, size: { type: "score", score: positionOf(size[0]), confidence: size[1] } },
});


const ON = JSON.stringify({ "model-routing": true });
const FALLBACKS = { tier: "sonnet", size: 3 };
const values = (d: AnsweredDecision) => Object.fromEntries(Object.entries(d.answers).map(([k, a]) => [k, a.value]));

test("provider absent: via none and the fallbacks, fetch zero times, no key read, no log, no diagnostic", async () => {
  const rigged = rig({ switches: ON });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.equal(decision.via, "none");
  assert.equal(decision.reason, "no triage provider is declared");
  assert.deepEqual(values(decision), FALLBACKS);
  assert.ok(decision.answers.tier.fellBack && decision.fellBack);
  assert.equal(rigged.net.calls.length, 0);
  assert.deepEqual([rigged.lines, rigged.reads, rigged.log()], [[], [], []]);
});

test("provider none, written explicitly: the same", async () => {
  const rigged = rig({ triage: { provider: "none" }, switches: ON });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.deepEqual([decision.via, values(decision), rigged.net.calls.length], ["none", FALLBACKS, 0]);
});

test("the key missing: fallbacks, no throw, fetch zero times, ONE diagnostic across 50 decisions, nothing logged", async () => {
  const rigged = rig({ triage: JEV, switches: ON, readKey: () => { throw new Error(`ENOENT: no such file ${KEY_PATH}`); } });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
    assert.deepEqual([decision.via, decision.reason, values(decision)], ["none", "triage-unavailable", FALLBACKS]);
  }
  assert.equal(rigged.net.calls.length, 0);
  assert.equal(rigged.lines.length, 1);
  assert.ok(!rigged.lines[0].includes(KEY_PATH));
  assert.deepEqual(rigged.log(), [], "a decision that asked nobody writes no line");
});

async function assertSwitchedOff(switches: string | undefined) {
  const rigged = rig({ triage: JEV, switches });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.deepEqual([decision.via, decision.reason, values(decision)], ["none", "the use is switched off", FALLBACKS], String(switches));
  assert.deepEqual([rigged.net.calls.length, rigged.reads, rigged.lines, rigged.log()], [0, [], [], []], String(switches));
}

test("the use switched off: no file, a false, or another use's true all fall back with fetch zero times and no key read", async () => {
  for (const switches of [undefined, JSON.stringify({ "model-routing": false }), JSON.stringify({ "review-depth": true }), "{}"]) await assertSwitchedOff(switches);
});

async function assertMalformedSwitchesNamedOnce(text: string) {
  const rigged = rig({ triage: JEV, switches: text });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
    assert.deepEqual([decision.via, rigged.net.calls.length], ["none", 0]);
  }
  assert.equal(rigged.lines.length, 1, "one line per process, not one per decision");
  assert.ok(rigged.lines[0].includes(rigged.deps.switchesPath!), "names the file");
  assert.ok(!rigged.lines[0].includes(SECRET_FILE_TEXT), "does not echo it");
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.equal(decision.reason, "the use is switched off: the switches file could not be used", "the reason is not the plain `switched off` of a file that said so");
  assert.ok(!JSON.stringify(decision).includes(SECRET_FILE_TEXT));
}

test("a malformed switch file turns every use off with ONE diagnostic naming the file and never its content", async () => {
  for (const text of ["{ not json " + SECRET_FILE_TEXT, JSON.stringify([SECRET_FILE_TEXT]), JSON.stringify({ "model-routing": SECRET_FILE_TEXT })]) await assertMalformedSwitchesNamedOnce(text);
});

test("CONTROL: provider on, use on: one request carrying the key, both questions and the state; answers come back with their confidence", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.deepEqual([decision.via, decision.fellBack, values(decision)], ["jev", false, { tier: "haiku", size: 2 }]);
  assert.deepEqual([decision.answers.tier.confidence, decision.answers.size.confidence], [0.95, 0.95]);
  assert.equal(rigged.net.calls.length, 1);
  assert.equal(rigged.net.calls[0].init.headers.Authorization, `Bearer ${FAKE_KEY}`);
  const sent = JSON.parse(rigged.net.calls[0].init.body);
  assert.deepEqual(sent.state, STATE);
  assert.deepEqual(sent.questions.tier, { type: "choice", instructions: "Which tier?", criteria: QUESTIONS.tier.type === "choice" ? QUESTIONS.tier.criteria : {} });
  assert.deepEqual(sent.questions.size, { type: "score", instructions: "How big?", criteria: [...LEVELS] }, "a score's levels go as `criteria`, an ordered array, and no `fallback`");
  assert.ok(!("fallback" in sent.questions.tier) && !("minConfidence" in sent.questions.tier), "the fallback is the caller's and is not sent");
});

test("a confidence under the floor replaces THAT answer with its fallback and says so; the other answer stands", async () => {
  const rigged = rig({ triage: JEV, switches: ON, reply: { body: reply(["haiku", 0.89], [4, 0.95]) } });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.deepEqual(values(decision), { tier: "sonnet", size: 4 });
  assert.deepEqual([decision.via, decision.fellBack, decision.answers.tier.fellBack, decision.answers.size.fellBack], ["jev", true, true, false]);
  assert.equal(decision.answers.tier.asked, "haiku");
  assert.match(decision.answers.tier.reason!, /haiku at 0\.89, under the floor 0\.9/);
});

/** The level a provider's score of `score` is read as, or `fallback` when it is malformed. */
async function askedScore(score: unknown) {
  const body = { answers: { tier: { type: "choice", choice: "haiku", probabilities: {}, confidence: 0.99 }, size: { type: "score", score, confidence: 0.99 } } };
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rig({ triage: JEV, switches: ON, reply: { body } }).deps });
  return decision.answers.size.fellBack ? "fallback" : decision.answers.size.value;
}

test("a score is read from the provider's zero-based fractional position: ROUNDED to the nearest level and moved to 1..5; a position outside the five levels is malformed", async () => {
  const cases: [unknown, unknown][] = [[0, 1], [0.04, 1], [0.49, 1], [0.5, 2], [1.6, 3], [2, 3], [3.4, 4], [4, 5], [4.4, 5], [4.6, "fallback"], [5, "fallback"], [-0.4, 1], [-0.6, "fallback"], ["2", "fallback"], [null, "fallback"]];
  for (const [position, level] of cases) assert.equal(await askedScore(position), level, `position ${String(position)}`);
});

test("a question's own floor beats the host's: 0.8 passes a 0.9 host floor when the question says 0.7, and fails when it says 0.85", async () => {
  const rigged = rig({ triage: JEV, switches: ON, reply: { body: reply(["haiku", 0.8], [4, 0.8]) } });
  const low = { ...QUESTIONS, tier: { ...QUESTIONS.tier, minConfidence: 0.7 } as Question, size: { ...QUESTIONS.size, minConfidence: 0.85 } as Question };
  const decision = await decide("model-routing", { state: STATE, questions: low, deps: rigged.deps });
  assert.deepEqual([decision.answers.tier.fellBack, decision.answers.size.fellBack], [false, true]);
});

const FLOORS = JSON.stringify({ "model-routing.tier": 0.95 });
const MALFORMED_FLOORS = [
  "{ not json " + SECRET_FILE_TEXT,
  JSON.stringify([SECRET_FILE_TEXT]),
  JSON.stringify({ "model-routing.tier": SECRET_FILE_TEXT }),
  JSON.stringify({ "model-routing.tier": "0.95" }),
  JSON.stringify({ "model-routing.tier": 1.5 }),
  JSON.stringify({ "model-routing.tier": -0.1 }),
];

test("a calibrated floor above the host's sends an answer between them to the fallback; one below keeps it; another use's floor is not this one's", async () => {
  const between = rig({ triage: JEV, switches: ON, floors: FLOORS, reply: { body: reply(["haiku", 0.92], [2, 0.92]) } });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: between.deps });
  assert.deepEqual([decision.answers.tier.fellBack, decision.answers.size.fellBack, values(decision)], [true, false, { tier: "sonnet", size: 2 }], "tier has its own 0.95, size keeps the host's 0.9");
  assert.match(decision.answers.tier.reason!, /haiku at 0\.92, under the floor 0\.95/);
  const below = rig({ triage: JEV, switches: ON, floors: JSON.stringify({ "model-routing.tier": 0.5 }), reply: { body: reply(["haiku", 0.89], [2, 0.95]) } });
  assert.deepEqual(values(await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: below.deps })), { tier: "haiku", size: 2 }, "0.89 is under the host's 0.9 but over the calibrated 0.5");
  const otherUse = rig({ triage: JEV, switches: ON, floors: JSON.stringify({ "review-depth.tier": 0.99 }), reply: { body: reply(["haiku", 0.92], [2, 0.95]) } });
  const otherDecision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: otherUse.deps });
  assert.equal(otherDecision.answers.tier.fellBack, false, "a floor keyed to review-depth is not model-routing's");
});

test("a question's own minConfidence beats its calibrated floor: 0.8 passes a calibrated 0.95 when the question says 0.7", async () => {
  const rigged = rig({ triage: JEV, switches: ON, floors: FLOORS, reply: { body: reply(["haiku", 0.8], [2, 0.95]) } });
  const own = { ...QUESTIONS, tier: { ...QUESTIONS.tier, minConfidence: 0.7 } as Question };
  const ownDecision = await decide("model-routing", { state: STATE, questions: own, deps: rigged.deps });
  assert.equal(ownDecision.answers.tier.fellBack, false);
});

async function assertMalformedFloorsIgnored(text: string) {
  const rigged = rig({ triage: JEV, switches: ON, floors: text, reply: { body: reply(["haiku", 0.92], [2, 0.95]) } });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
    assert.equal(decision.answers.tier.fellBack, false, `${text}: the host's floor stands`);
  }
  assert.equal(rigged.lines.length, 1, `${text}: one line per process, not one per decision`);
  assert.ok(rigged.lines[0].includes(rigged.floorsPath), "names the floors file");
  assert.ok(!rigged.lines[0].includes(SECRET_FILE_TEXT), "does not echo it");
  assert.equal(rigged.net.calls.length, 5, "the provider is still asked, once per decision");
}

test("no calibrated floors file, or one that cannot be used, changes nothing: the host's floor stands, and a bad file says ONE line naming it and never its text", async () => {
  const plain = rig({ triage: JEV, switches: ON, reply: { body: reply(["haiku", 0.92], [2, 0.95]) } });
  const none = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: plain.deps });
  assert.deepEqual([none.answers.tier.fellBack, none.answers.size.fellBack, plain.lines], [false, false, []], "0.92 is over the host's 0.9 with no file");
  for (const text of MALFORMED_FLOORS) await assertMalformedFloorsIgnored(text);
});

test("a switches file and a floors file that cannot be used say ONE line each under one process state: the switches line does not swallow the floors line", async () => {
  const switched = rig({ triage: JEV, switches: "{ not json" });
  await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: switched.deps });
  const floored = rig({ triage: JEV, switches: ON, floors: MALFORMED_FLOORS[0], reply: { body: reply(["haiku", 0.92], [2, 0.95]) } });
  const sameProcess = { ...floored.deps, state: switched.deps.state };
  for (let i = 0; i < 3; i += 1) await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: sameProcess });
  assert.equal(switched.lines.length, 1, "the switches line");
  assert.equal(floored.lines.length, 1, "the floors line is said once, although the switches line was said under the same state");
  assert.ok(floored.lines[0].includes(floored.floorsPath), "and it names the floors file");
});

test("the floors are not read from decisions.json: a number there is a non-boolean that turns every use off, and a floor is never taken from it", async () => {
  const rigged = rig({ triage: JEV, switches: JSON.stringify({ "model-routing": true, "model-routing.tier": 0.95 }), reply: { body: reply(["haiku", 0.92], [2, 0.95]) } });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.deepEqual([decision.via, decision.reason, rigged.net.calls.length], ["none", "the use is switched off: the switches file could not be used", 0]);
  const floorsOnly = rig({ triage: JEV, switches: ON, reply: { body: reply(["haiku", 0.92], [2, 0.95]) } });
  const floorsOnlyDecision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: floorsOnly.deps });
  assert.equal(floorsOnlyDecision.answers.tier.fellBack, false, "with no floors file the tier is the host's 0.9 and 0.92 passes");
});

async function assertDisallowedAnswerFallsBack(body: unknown) {
  const rigged = rig({ triage: JEV, switches: ON, reply: { body } });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.ok(Object.values(decision.answers).some((a) => a.fellBack), JSON.stringify(body));
  for (const a of Object.values(decision.answers)) {
    if (a.fellBack) assert.ok(Object.values(FALLBACKS).includes(a.value as never));
  }
}

test("an answer the question does not allow falls back to its fallback: a choice outside the criteria, a score of 6, a confidence of 2, a missing answer", async () => {
  for (const body of [reply(["gpt", 0.99], [2, 0.99]), reply(["haiku", 0.99], [6, 0.99]), reply(["haiku", 2], [2, 2]), { answers: {} }, { answers: { tier: "haiku", size: 5 } }]) await assertDisallowedAnswerFallsBack(body);
  const rigged = rig({ triage: JEV, switches: ON, reply: { body: reply(["gpt", 0.99], [6, 0.99]) } });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.deepEqual([decision.via, decision.reason, values(decision)], ["none", "the API's answer was not a choice with a confidence", FALLBACKS]);
});

async function assertFailingApiFallsBack(failing: ProviderReply) {
  const rigged = rig({ triage: JEV, switches: ON, reply: failing });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.deepEqual([decision.via, values(decision), rigged.net.calls.length], ["none", FALLBACKS, 1], JSON.stringify(failing));
  assert.equal(rigged.log().length, 1, "a request went out, so the failure is logged");
}

/**
 * A project directory, a host, a fake network and everything one run can leak through. `switches` is the text of `.agent-org/decisions.json`, absent when `undefined`; `floors` is the text of `.agent-org/confidence-floors.json`, the same.
 * @param options the run's settings, each optional
 * @param options.triage the host's triage declaration
 * @param options.switches the text of the switches file
 * @param options.floors the text of the calibrated floors file
 * @param options.reply the reply the fake API gives
 * @param options.readKey the function that reads the key from a path
 */
function rig(options: RigOptions = {}) {
  const directory = temporaryDirectory("decision-provider-");
  const floorsPath = join(directory, ".agent-org", "confidence-floors.json");
  if (options.switches !== undefined) {
    mkdirSync(join(directory, ".agent-org"));
    writeFileSync(decisionSwitchesPath(directory), options.switches);
  }
  if (options.floors !== undefined) {
    mkdirSync(join(directory, ".agent-org"), { recursive: true });
    writeFileSync(floorsPath, options.floors);
  }
  const net = fakeFetch(options.reply ?? { body: reply(["haiku", 0.95], [2, 0.95]) });
  const lines: string[] = [];
  const reads: string[] = [];
  const logPath = decisionLogPathFrom(join(directory, "state", "wake-ledger"));
  const dependencies: DecisionDependencies = {
    host: withTriage(options.triage), fetch: net.fn, state: freshState(), timeoutMs: 50, diagnostic: (line) => { lines.push(line); },
    readKey: options.readKey ?? ((path) => { reads.push(path); return FAKE_KEY; }),
    switchesPath: decisionSwitchesPath(directory), logPath, id: "row-4628", now: () => 1_000,
  };
  const log = () => (existsSync(logPath) ? readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { deps: dependencies, net, lines, reads, log, logPath, floorsPath };
}

function fakeFetch(canned: ProviderReply) {
  const calls: FetchCall[] = [];
  const function_ = (async (url: string, init: any) => {
    calls.push({ url, init });
    if (canned.throws) throw new Error("connection refused");
    if (canned.hangs) return new Promise(() => {});
    return { ok: (canned.status ?? 200) < 400, status: canned.status ?? 200, json: async () => canned.body };
  }) as unknown as typeof fetch;
  return { fn: function_, calls };
}

test("a failing API takes the fallbacks and never throws: HTTP 500, a thrown fetch, a timeout", async () => {
  for (const failing of [{ status: 500 }, { throws: true }, { hangs: true }]) await assertFailingApiFallsBack(failing);
});

test("a state over the cap is not sent; a use this tool does not know is not asked; no question is no request", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  const big = { body: "x".repeat(MAX_STATE_BYTES) };
  const bigDecision = await decide("model-routing", { state: big, questions: QUESTIONS, deps: rigged.deps });
  assert.equal(bigDecision.reason, "the state is too large to send");
  const nonsenseDecision = await decide("nonsense" as never, { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  assert.equal(nonsenseDecision.reason, "the use is not one this tool knows");
  const unaskedDecision = await decide("model-routing", { state: STATE, questions: {}, deps: rigged.deps });
  assert.equal(unaskedDecision.reason, "no question was asked");
  assert.equal(rigged.net.calls.length, 0);
});

test("a deps that throws is a decision that failed, not a throw: the fallbacks, one line, no error text", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: { ...rigged.deps, switches: new Proxy({}, { get() { throw new Error(`boom ${KEY_PATH}`); } }) } });
  assert.deepEqual([decision.via, decision.reason, values(decision)], ["none", "the decision read failed", FALLBACKS]);
  assert.equal(rigged.lines.length, 1);
  assert.ok(!rigged.lines[0].includes(KEY_PATH));
});

test("the log: one line per asked decision with use, questions, answers, via, fellBack, outcome asked, at and the state's FIELD NAMES; no state value and no key", async () => {
  const rigged = rig({ triage: JEV, switches: ON, reply: { body: reply(["haiku", 0.89], [4, 0.95]) } });
  await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  const lines = rigged.log();
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], {
    use: "model-routing", id: "row-4628", fields: ["row", "title"], questions: ["tier", "size"], via: "jev", fellBack: true, outcome: "asked", at: 1_000,
    answers: {
      tier: { value: "sonnet", confidence: 0.89, fellBack: true, asked: "haiku", reason: "haiku at 0.89, under the floor 0.9" },
      size: { value: 4, confidence: 0.95, fellBack: false },
    },
  });
  const raw = readFileSync(rigged.logPath, "utf8");
  assert.ok(!raw.includes(SECRET_STATE) && !raw.includes(FAKE_KEY), "neither the state's values nor the key reach the log");
});

test("recordOutcome appends the eventual outcome under the same id; without a logPath it writes nothing and does not throw", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  recordOutcome("model-routing", "row-4628", { outcome: "merged", deps: { logPath: rigged.logPath, now: () => 2_000 } });
  const lines = rigged.log();
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[1], { use: "model-routing", id: "row-4628", outcome: "merged", at: 2_000 });
  recordOutcome("model-routing", "row-4628", { outcome: "route sonnet/high via fallback", deps: { logPath: rigged.logPath, now: () => 3_000 }, reason: "the use is switched off" });
  assert.deepEqual(rigged.log().at(-1), { use: "model-routing", id: "row-4628", outcome: "route sonnet/high via fallback", reason: "the use is switched off", at: 3_000 });
  assert.equal(rigged.log().length, 3);
  recordOutcome("model-routing", "row-4628", { outcome: "merged", deps: {} });
  assert.equal(rigged.log().length, 3);
  const lost: string[] = [];
  recordOutcome("model-routing", "x", { outcome: "merged", deps: { logPath: join(rigged.logPath, "inside-a-file"), diagnostic: (line) => { lost.push(line); } } });
  assert.equal(lost.length, 1);
});

const asBeforeTheChange = (lines: any[]) => lines.map(({ outcome, ...rest }) => (rest.answers === undefined ? { outcome, ...rest } : rest));
const withoutOutcome = (lines: any[]) => lines.filter((entry) => entry.outcome === undefined);

test("a routing is ONE counted decision and no line of it reads outcome None: the request line says asked, and the outcome beside it closes it", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  recordOutcome("model-routing", "row-4628", { outcome: "route haiku/high via jev", deps: { logPath: rigged.logPath, now: () => 2_000 }, reason: "the provider answered" });
  const lines = rigged.log();
  assert.equal(lines.length, 2, "two lines are written, as before");
  assert.deepEqual(lines.map((entry) => entry.outcome), [OUTCOME_ASKED, "route haiku/high via jev"]);
  assert.deepEqual(withoutOutcome(lines), [], "no line reads outcome None");
  assert.deepEqual(decisionsIn(lines), [{ use: "model-routing", id: "row-4628", at: 1_000, asked: true, outcome: "route haiku/high via jev", reason: "the provider answered" }]);
});

test("the control: the writer as it was leaves two lines per routing and one of them None, and the same reading still counts one", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: rigged.deps });
  recordOutcome("model-routing", "row-4628", { outcome: "route haiku/high via jev", deps: { logPath: rigged.logPath, now: () => 2_000 } });
  const before = asBeforeTheChange(rigged.log());
  assert.equal(before.length, 2, "counted by line it is two decisions");
  assert.equal(withoutOutcome(before).length, 1, "and one of them reads None: this is the defect, and the check above is what notices it gone");
  assert.equal(decisionsIn(before).length, 1);
  assert.deepEqual(decisionsIn(before), decisionsIn(rigged.log()), "the old shape and the new read as the same decision");
});

test("decisionsIn over a mixed log: old requests, new requests, outcome-only routings, a repeated id and an open request each count once; lines it cannot read are skipped", () => {
  const request = (id: string, at: number, outcome?: string) => ({ use: "model-routing", id, fields: ["row"], questions: ["tier"], answers: { tier: { value: "sonnet", fellBack: true } }, via: "jev", fellBack: false, ...(outcome === undefined ? {} : { outcome }), at });
  const done = ({ id, outcome, at, reason }: LoggedOutcome) => ({ use: "model-routing", id, outcome, ...(reason === undefined ? {} : { reason }), at });
  const log = [
    request("row-1", 10),
    done({ id: "row-1", outcome: "route haiku/high via jev", at: 11 }),
    done({ id: "row-2", outcome: "route haiku/high via override", at: 12 }),
    request("row-3", 20, "asked"),
    done({ id: "row-3", outcome: "route sonnet/high via fallback", at: 21, reason: "under the floor" }),
    request("row-1", 30, "asked"),
    done({ id: "row-1", outcome: "route sonnet/high via jev", at: 31 }),
    request("row-4", 40, "asked"),
    request("row-5", 41, "asked"),
    request("row-6", 42, "asked"),
    done({ id: "row-6", outcome: "route haiku/high via jev", at: 43 }),
    done({ id: "row-5", outcome: "route sonnet/high via jev", at: 44 }),
    { use: "wake-triage", via: "none", answers: {}, at: 50 },
    null, "not an object", { outcome: "no use" }, { use: "model-routing", at: 60 },
  ];
  assert.deepEqual(decisionsIn(log).map((d) => [d.id, d.at, d.asked, d.outcome]), [
    ["row-1", 10, true, "route haiku/high via jev"],
    ["row-2", 12, false, "route haiku/high via override"],
    ["row-3", 20, true, "route sonnet/high via fallback"],
    ["row-1", 30, true, "route sonnet/high via jev"],
    ["row-4", 40, true, OUTCOME_ASKED],
    ["row-5", 41, true, "route sonnet/high via jev"],
    ["row-6", 42, true, "route haiku/high via jev"],
    [undefined, 50, true, OUTCOME_ASKED],
  ]);
  assert.equal(decisionsIn(log).find((d) => d.id === "row-3")?.reason, "under the floor");
  assert.deepEqual(decisionsIn([]), []);
});

test("a log that cannot be written does not take the decision with it", async () => {
  const rigged = rig({ triage: JEV, switches: ON });
  mkdirSync(join(rigged.logPath, ".."), { recursive: true });
  writeFileSync(rigged.logPath, "a file where the log's directory would have to be");
  const decision = await decide("model-routing", { state: STATE, questions: QUESTIONS, deps: { ...rigged.deps, logPath: join(rigged.logPath, "decisions") } });
  assert.deepEqual([decision.via, values(decision)], ["jev", { tier: "haiku", size: 2 }]);
  assert.equal(rigged.lines.filter((line) => /could not be written/.test(line)).length, 1);
});

const answer = (choice: string) => ({ type: "choice", choice, probabilities: {}, confidence: 0.95 });

test("triageOrder is a caller: a host's own `triage` declaration is its switch (no decisions.json needed), and it asks five atomic questions over the order's facts and writes no log (#4631)", async () => {
  const names = ["asks-this-seat", "repeat", "names-red-main", "names-chairman-direction", "informational-only"];
  const body = { answers: Object.fromEntries(names.map((n) => [n, answer(n === "informational-only" ? "yes" : "no")])) };
  const rigged = rig({ triage: JEV, reply: { body } });
  const order = { cause: "answer-owed", causeKey: "product-manager/answer-owed/row-1", session: "product-manager" };
  const asTriageCaller = withoutKeys(rigged.deps, "logPath");
  const triaged = await triageOrder(order, asTriageCaller);
  assert.deepEqual([triaged.route, triaged.via, triaged.confidence], ["digest", "jev", 0.95]);
  const { questions, ...rest } = JSON.parse(rigged.net.calls[0].init.body);
  assert.deepEqual(rest, { state: order, model: "jev-latest" });
  assert.deepEqual(Object.keys(questions), names);
  assert.deepEqual(Object.keys(questions["repeat"]), ["type", "instructions", "criteria"]);
  assert.deepEqual(rigged.log(), [], "triageOrder passes no logPath, so it writes nothing it did not write before");
});
