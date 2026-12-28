import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { ExecResult } from "../../plugins/manifest.types.ts";
import { headlessArguments } from "./headless-claude.ts";
import { createReadiness, LOW_READINESS, READINESS_BOUNDS, readinessPath, readinessPrompt, readinessRoute, recordFault, scoreOf } from "./readiness.ts";
import type { AnswerWaiter, KeptFile, LowOnlyView, PostOptions, ReadinessAnswer, ReasonOnlyView, ScoreOnlyView, ScorerOptions } from "./readiness.types.ts";

const NOW = Date.UTC(2026, 10, 14, 6);

/** The score kept for ticket A11-1 in the state directory `directory`. */
const keptScore = (directory: string): number => JSON.parse(readFileSync(readinessPath(directory), "utf8")).scores["A11-1"].score;

/**
 * A ticket as the page lists it, with `description`.
 * @param key the ticket's key, such as A11-1
 * @param description the ticket's description text
 */
const ticketOf = (key: string, description: string): Ticket => ({ key, title: `Title of ${key}`, description, url: "", branch: "", status: "Backlog", statusOrder: 1, team: "A11", project: null, priority: 0, parent: null });

/** A vague ticket: no acceptance criteria and no repository named. */
const VAGUE = ticketOf("A11-1", "Make the board nicer.");

/** The headless run's JSON result answering `reply`. */
const answered = (reply: unknown): ExecResult => ({ status: 0, stdout: JSON.stringify({ type: "result", is_error: false, result: JSON.stringify(reply) }), stderr: "" });

const LOW = { score: 20, reasons: ["No acceptance criteria.", "No repository is named."] };

test("A11-443: a ticket with no acceptance criteria and no repository is scored low by the model, with its reasons, and is pending until then", async () => {
  const { readiness, prompts } = scorer();
  assert.deepEqual(post(readiness, [VAGUE]), [200, { on: true, scores: { "A11-1": { state: "pending" } } }], "the page is answered at once, without waiting for the model");
  await readiness.idle();
  assert.deepEqual(post(readiness, [VAGUE]), [200, { on: true, scores: { "A11-1": { state: "scored", score: 20, reasons: ["No acceptance criteria.", "No repository is named."], low: true } } }]);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Acceptance criteria/);
  assert.match(prompts[0], /Repository/);
  assert.match(prompts[0], /Make the board nicer\./);
});

test("A11-443: a ticket whose description has not changed since it was scored is answered from the kept score, and the model is not asked again, even by a board started again", async () => {
  const first = scorer();
  post(first.readiness, [VAGUE]);
  await first.readiness.idle();
  post(first.readiness, [VAGUE]);
  post(first.readiness, [VAGUE]);
  assert.equal(first.prompts.length, 1, "opened again: no model call");
  const restarted = scorer({ directory: first.directory });
  assert.equal((post(restarted.readiness, [VAGUE])[1].scores["A11-1"] as ScoreOnlyView).score, 20);
  assert.equal(restarted.prompts.length, 0, "the score is kept in the state directory, by the description's hash");
  assert.equal(keptScore(first.directory), 20);
});

test("A11-443: a changed description is scored again, once", async () => {
  const { readiness, prompts } = scorer();
  post(readiness, [VAGUE]);
  await readiness.idle();
  const changed = ticketOf("A11-1", "Make the board nicer.\n\n## Acceptance criteria\n\nGiven a ticket, when the page opens, then it shows. **Repository:** agent-org");
  assert.deepEqual(post(readiness, [changed])[1].scores["A11-1"], { state: "pending" });
  post(readiness, [changed]);
  await readiness.idle();
  assert.equal(prompts.length, 2);
});

test("A11-443: a ticket asked for again while its score is being made starts no second call, and no more than two calls run at once", async () => {
  let running = 0;
  let most = 0;
  const { readiness, prompts } = scorer({ reply: async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((done) => setTimeout(done, 5));
    running -= 1;
    return answered(LOW);
  } });
  const tickets = ["A11-1", "A11-2", "A11-3", "A11-4"].map((key) => ticketOf(key, `Ticket ${key}`));
  post(readiness, tickets);
  post(readiness, tickets);
  await readiness.idle();
  assert.equal(prompts.length, 4);
  assert.equal(most, 2);
});

test("A11-443: an answer for an older description that ends after the newer one's is dropped, so the newer score stands and is not asked for again", async () => {
  const slow = new Map<string, AnswerWaiter>();
  const { readiness, prompts } = scorer({ reply: (prompt) => new Promise((done) => { slow.set(prompt.includes("first") ? "old" : "new", done); }) });
  post(readiness, [ticketOf("A11-1", "The first text.")]);
  post(readiness, [ticketOf("A11-1", "The second text.")]);
  await new Promise((done) => setTimeout(done, 1));
  present(slow.get("new"), "the pending answer for the new text")(answered({ score: 80, reasons: [] }));
  await new Promise((done) => setTimeout(done, 1));
  present(slow.get("old"), "the pending answer for the old text")(answered(LOW));
  await readiness.idle();
  assert.deepEqual(post(readiness, [ticketOf("A11-1", "The second text.")])[1].scores["A11-1"], { state: "scored", score: 80, reasons: [], low: false });
  assert.equal(prompts.length, 2);
});

test("A11-443: a score under LOW_READINESS is low", async () => {
  const { readiness } = scorer({ reply: () => answered({ score: LOW_READINESS - 1, reasons: [] }) });
  post(readiness, [VAGUE]);
  await readiness.idle();
  assert.equal((post(readiness, [VAGUE])[1].scores["A11-1"] as LowOnlyView).low, true);
});

test("A11-443: a call that fails is kept as failed and said, and is not tried again until the description changes", async () => {
  const { readiness, prompts, said } = scorer({ reply: () => ({ status: 1, stdout: "", stderr: "claude: the allowance is spent" }) });
  post(readiness, [VAGUE]);
  await readiness.idle();
  const [, answer] = post(readiness, [VAGUE]);
  assert.equal(answer.scores["A11-1"]?.state, "failed");
  assert.equal(prompts.length, 1);
  assert.deepEqual(said, ["the readiness of A11-1 could not be scored: the model's answer could not be read (exit 1): claude: the allowance is spent"]);
});

async function assertMalformedRecordFailsClosed(what: string, record: unknown, why: RegExp) {
  const directory = keptFile(JSON.stringify({ scores: { "A11-9": SCORED, "A11-1": record } }));
  try {
    await assertFailsClosed(directory, why);
    await assertFailsClosed(directory, /bad record for A11-1/);
  } catch (error) {
    throw new Error(`${what}: ${(error as Error).message}`, { cause: error });
  }
}

/** A state directory whose kept scores file holds `contents`, written as is. */
function keptFile(contents: string): string {
  const directory = temporaryDirectory("readiness-");
  mkdirSync(dirname(readinessPath(directory)), { recursive: true });
  writeFileSync(readinessPath(directory), contents);
  return directory;
}

/**
 * Asks the scorer over `directory` for a ticket with a description and one without, twice, and checks it fails closed: each failed with why, no model call, the file unchanged, said once.
 * @param directory the state directory whose kept scores file is read
 * @param why the reason the failure must give
 */
async function assertFailsClosed(directory: string, why: RegExp): Promise<void> {
  const before = readFileSync(readinessPath(directory));
  const { readiness, prompts, said } = scorer({ directory });
  const empty = ticketOf("A11-2", "");
  for (let ask = 0; ask < 2; ask += 1) await assertAskFailsBothWith(readiness, empty, why);
  assert.equal(prompts.length, 0, "the model is not asked");
  assert.deepEqual(readFileSync(readinessPath(directory)), before, "the file is left byte for byte as it was");
  assert.equal(said.length, 1, "the unreadable file is said once, not on every ask");
  assert.match(said[0], why);
}

async function assertAskFailsBothWith(readiness: ReturnType<typeof scorer>["readiness"], empty: Ticket, why: RegExp) {
  const [, answer] = post(readiness, [VAGUE, empty]);
  for (const key of ["A11-1", "A11-2"]) assertFailedWithReason(answer, key, why);
  await readiness.idle();
}

function assertFailedWithReason(answer: ReadinessAnswer, key: string, why: RegExp) {
  const view = answer.scores[key];
  assert.equal(view?.state, "failed", `${key} is failed, not scored again`);
  assert.match((view as ReasonOnlyView).reason, why);
}

/** A scorer over a fresh state directory (or `directory`), asking a model that answers `reply` to every prompt, and what it was asked and said. */
function scorer({ reply = (): ExecResult => answered(LOW), directory = temporaryDirectory("readiness-") }: ScorerOptions = {}) {
  const prompts: string[] = [];
  const said: string[] = [];
  const readiness = createReadiness({ stateDir: directory, now: () => NOW, log: (line) => { said.push(line); }, ask: async (prompt) => { prompts.push(prompt); return reply(prompt); } });
  return { readiness, prompts, said, directory };
}

/**
 * `POST /api/readiness` for `keys` over `readiness`, with the page's copies `tickets`.
 * @param readiness the scorer the route asks
 * @param tickets the tickets the page has copies of
 * @param options the request's keys and on flag
 * @param options.keys the ticket keys the page asks for
 * @param options.on whether tickets.readiness is on
 */
function post(readiness: ReturnType<typeof scorer>["readiness"], tickets: readonly Ticket[], { keys = tickets.map(({ key }) => key), on = true }: PostOptions = {}): [number, ReadinessAnswer] {
  const answer = readinessRoute({ on, readiness, known: new Map(tickets.map((ticket) => [ticket.key, ticket])) }, { method: "POST", path: "/api/readiness", body: { keys } });
  assert.ok(answer !== undefined, "the route answers POST /api/readiness");
  return answer;
}

test("A11-443: a kept scores file that is not JSON fails closed: no model call, the file is not written over, and every ticket is failed with why", async () => {
  await assertFailsClosed(keptFile('{"scores": {"A11-1": {"hash": "'), /cannot be read/);
});

test("A11-443: a kept scores file that is JSON but not { scores: {...} } fails closed", async () => {
  await assertFailsClosed(keptFile('{"scores": 5}'), /does not hold/);
  await assertFailsClosed(keptFile("[]"), /does not hold/);
});

test("A11-443: a kept scores file with no scores, or null scores, fails closed: the board always writes { scores: {...} }", async () => {
  await assertFailsClosed(keptFile("{}"), /does not hold/);
  await assertFailsClosed(keptFile('{"scores": null}'), /does not hold/);
});

/** A good scored record and a good failed one, each changed in one field per row below. */
const SCORED = { hash: "h1", at: NOW, score: 80, reasons: ["Fine."] };
const FAILED = { hash: "h1", at: NOW, failed: "the model was down" };

/** One malformed record at every depth of a kept file, by what is wrong with it. Each makes the whole file unreadable, and a good record beside it is not served from such a file. */
const BAD_RECORDS: ReadonlyArray<readonly [string, unknown, RegExp]> = [
  ["a null record", null, /not an object/],
  ["a number record", 5, /not an object/],
  ["a string record", "h1", /not an object/],
  ["a list record", [SCORED], /not an object/],
  ["no hash", { at: NOW, score: 80, reasons: [] }, /fields are/],
  ["a numeric hash", { ...SCORED, hash: 7 }, /hash is not/],
  ["an empty hash", { ...SCORED, hash: "" }, /hash is not/],
  ["no at", { hash: "h1", score: 80, reasons: [] }, /fields are/],
  ["a string at", { ...SCORED, at: "now" }, /at is not/],
  ["a null at", { ...SCORED, at: null }, /at is not/],
  ["a string score", { ...SCORED, score: "80" }, /score is not/],
  ["a score over 100", { ...SCORED, score: 101 }, /score is not/],
  ["a negative score", { ...SCORED, score: -1 }, /score is not/],
  ["no reasons", { hash: "h1", at: NOW, score: 80 }, /fields are/],
  ["reasons that are a string", { ...SCORED, reasons: "Fine." }, /reasons is not a list/],
  ["a reason that is not a string", { ...SCORED, reasons: ["Fine.", 3] }, /reasons holds/],
  ["a numeric failed", { ...FAILED, failed: 1 }, /failed is not/],
  ["neither score nor failed", { hash: "h1", at: NOW }, /fields are/],
  ["both score and failed", { ...SCORED, failed: "x" }, /fields are/],
  ["a field the board never writes", { ...SCORED, extra: true }, /fields are/],
];

test("A11-443: a kept scores file holding one malformed record, at any depth, fails closed: no model call, the file unchanged, the key and the field named", async () => {
  for (const [what, record, why] of BAD_RECORDS) await assertMalformedRecordFailsClosed(what, record, why);
});

test("A11-443: every record the scorer writes (scored, failed, and the empty description's) reads back as good", async () => {
  const directory = temporaryDirectory("readiness-");
  let call = 0;
  const { readiness } = scorer({ directory, reply: () => (call++ === 0 ? answered(LOW) : { status: 1, stdout: "", stderr: "claude: down" }) });
  const tickets = [VAGUE, ticketOf("A11-2", "Another vague one."), ticketOf("A11-3", "")];
  post(readiness, tickets);
  await readiness.idle();
  const kept = JSON.parse(readFileSync(readinessPath(directory), "utf8")) as KeptFile;
  const records = Object.values(kept.scores);
  assert.equal(records.length, tickets.length, "a scored, a failed and an empty description's record are written");
  assert.ok(records.some((record) => "failed" in (record as object)), "one record is failed");
  for (const record of records) assert.ok(recordFault(record) === null, `${JSON.stringify(record)} reads back as good`);
  const again = scorer({ directory });
  const answeredScores = post(again.readiness, tickets)[1].scores;
  for (const [key, view] of Object.entries(answeredScores)) assert.notEqual(view.state, "pending", `${key} is answered from the file`);
  assert.equal(again.prompts.length, 0, "a file the scorer wrote is read back with no model call");
});

test("A11-443: a kept scores file that cannot be read fails closed", async () => {
  const directory = temporaryDirectory("readiness-");
  mkdirSync(readinessPath(directory), { recursive: true });
  const { readiness, prompts, said } = scorer({ directory });
  assert.equal(post(readiness, [VAGUE])[1].scores["A11-1"]?.state, "failed", "a path that cannot be read as a file (here a directory, EISDIR, whoever runs the test) is failed");
  await readiness.idle();
  assert.equal(prompts.length, 0, "the model is not asked");
  assert.match(said[0], /cannot be read/);
});

test("A11-443: a kept scores file put right is used without a restart", async () => {
  const directory = keptFile("not json");
  const { readiness, prompts } = scorer({ directory });
  assert.equal(post(readiness, [VAGUE])[1].scores["A11-1"]?.state, "failed");
  rmSync(readinessPath(directory));
  assert.deepEqual(post(readiness, [VAGUE])[1].scores["A11-1"], { state: "pending" }, "with the file gone, nothing is scored yet, so the call starts");
  await readiness.idle();
  assert.equal(prompts.length, 1);
  assert.equal(keptScore(directory), 20);
});

test("A11-443: a ticket with no description is scored 0 without asking the model", () => {
  const { readiness, prompts } = scorer();
  assert.deepEqual(post(readiness, [ticketOf("A11-1", "  \n")])[1].scores["A11-1"], { state: "scored", score: 0, reasons: ["The ticket has no description."], low: true });
  assert.equal(prompts.length, 0);
});

test("A11-443: while tickets.readiness is off the route answers off and asks the model nothing", async () => {
  const { readiness, prompts } = scorer();
  assert.deepEqual(post(readiness, [VAGUE], { keys: ["A11-1"], on: false }), [200, { on: false, scores: {} }]);
  await readiness.idle();
  assert.equal(prompts.length, 0);
});

test("A11-443: a ticket the page has no copy of is left out, keys that are not a list are refused, and another route is not this one's", () => {
  const { readiness } = scorer();
  assert.deepEqual(post(readiness, [], { keys: ["A11-9"] }), [200, { on: true, scores: {} }]);
  assert.throws(() => readinessRoute({ on: true, readiness, known: new Map() }, { method: "POST", path: "/api/readiness", body: { keys: "A11-1" } }), /keys must be a list/);
  assert.equal(readinessRoute({ on: true, readiness, known: new Map() }, { method: "GET", path: "/api/readiness", body: {} }), undefined);
});

test("A11-443: a score is a whole number from 0 to 100 with at most three one-line reasons, and a reply without one is none", () => {
  assert.deepEqual(scoreOf('```json\n{"score": 140.6, "reasons": ["a\\n b", 3, "c", "d", "e"]}\n```'), { score: 100, reasons: ["a b", "c", "d"] });
  assert.deepEqual(scoreOf('{"score": -4}'), { score: 0, reasons: [] });
  assert.equal(scoreOf('{"reasons": []}'), null);
  assert.equal(scoreOf("I cannot tell."), null);
});

test("A11-443: the score is asked of the cheap model, headless, with no tool and a spend bound", () => {
  assert.deepEqual(headlessArguments(READINESS_BOUNDS), ["-p", "--output-format", "json", "--model", "haiku", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--permission-prompts", "none", "--max-turns", "2", "--max-budget-usd", "0.1"]);
  assert.match(readinessPrompt(VAGUE), /^Ticket A11-1: Title of A11-1$/m);
});
