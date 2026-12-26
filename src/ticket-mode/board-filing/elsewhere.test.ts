// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- both trackers are the fake in memory, and the owning board is a function; nothing is spawned and no network is reached
/**
 * HEY-420: the findings of one pass that are bound for another board are grouped by defect before they are sent, and the owning board keeps the ones of later passes as comments on the ticket it already filed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { loadSignals } from "../board-signals/store.ts";
import { trackerWriteRoute } from "../board-routes/tracker-write-route.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { OwningBoardDependencies } from "../repo-holds/owning-board.ts";
import type { ForwardAnswer, ForwardRequest } from "../remote-access/remote-proxy.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { SearchOptions, Ticket } from "../ticket-source/source.ts";
import { FOUND_FILE, findingHash } from "./found.ts";
import { loadHeld } from "./held.ts";
import { loadLedger } from "./ledger.ts";
import { NO_MARKS, saveMarks, withReleased } from "./marks.ts";
import { QUIET_MS, syncBoardFiling } from "./sweep.ts";
import type { Options, Sent } from "./elsewhere.types.ts";

const NOW = Date.UTC(2026, 11, 26, 8);
const THEIRS = "hey-proxie/atomaut";
const OTHERS = "acme/shop";
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: [THEIRS, OTHERS] };
const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: NOW, configured: "a11ign/agent-org", movedTo: THEIRS };
const WORDINGS = ["board restart drops the held note", "held note drops at board restart", "the board drops a held note after a restart"] as const;
const KEYS = ["X-1", "X-2", "X-3"] as const;
const idOf = (key: string, title: string) => `found:${key}:${findingHash(title)}`;
const IDS = KEYS.map((key, index) => idOf(key, WORDINGS[index]));
const FILED: ForwardAnswer = { status: 200, body: JSON.stringify({ key: "B-9", url: "https://tracker.example.invalid/B-9" }) };

/** No clone here has an `origin`. */
const originRun = async () => ({ status: 2, stdout: "" });

/** A board that has read the three wordings of one defect, each from its own run, and not yet passed. `options` is as `boardOf` takes it. */
function threeWordings(options: Options = {}) {
  const board = boardOf(options);
  for (const [index, key] of KEYS.entries()) board.found(key, WORDINGS[index]);
  return board;
}

/** A board with no run on its queue yet; `found` puts a finished run on it, with one finding. `options` says what a test changes of it. */
function boardOf(options: Options = {}) {
  const { connections = [OWNER], answer = async () => FILED } = options;
  const stateDirectory = temporaryDirectory("elsewhere-");
  const tracker = createFakeTracker(KEYS.map((key) => fakeTicket(key, { team: "X", title: "A run's ticket" })));
  tracker.setFiling({ teams: ["X"], labels: { X: ["Ticket mode"] } });
  const queue = { entries: [] as Entry[], repoHolds: { "agent-org": TRANSFER } };
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap: 10 }, clones: {} };
  const clock = { ms: NOW };
  const context = { deps: { originRun }, source: tracker, store: { get: () => queue }, settings, now: () => clock.ms } as unknown as PoolContext;
  const sent: ForwardRequest[] = [];
  const owning: OwningBoardDependencies = {
    read: () => ({ connections, refusal: null, migrated: null }),
    connect: () => ({ reach: async () => ({ key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }), close: () => {} }),
    forward: async (_target, request) => {
      sent.push(request);
      return answer(request);
    },
  };
  return {
    sent: (): Sent[] => sent.map(({ body }) => JSON.parse(String(body)) as Sent),
    found: (key: string, title: string, repository: string | null = THEIRS) => {
      queue.entries.push({ ticket: { key }, phase: "finished", repos: ["agent-org"] } as unknown as Entry);
      mkdirSync(ticketDirectory(settings as never, key), { recursive: true });
      writeFileSync(join(ticketDirectory(settings as never, key), FOUND_FILE), JSON.stringify([{ title, description: `What ${key} saw.`, ...(repository === null ? {} : { repository }) }]));
    },
    release: (id: string) => saveMarks(stateDirectory, withReleased(NO_MARKS, id, clock.ms)),
    pass: () => syncBoardFiling(context, () => {}, owning),
    advance: (ms: number) => { clock.ms += ms; },
    filedUnder: (ids: readonly string[]) => ids.map((id) => loadLedger(stateDirectory).filed[id]?.key),
    unconfirmed: () => Object.keys(loadLedger(stateDirectory).unconfirmed ?? {}).toSorted((a, b) => a.localeCompare(b)),
    held: () => loadHeld(stateDirectory).map(({ id, why }) => [id, why]).toSorted(([a], [b]) => a.localeCompare(b)),
    reasons: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held").map(({ reason }) => reason),
  };
}

/** The tickets the owning board of these tests has filed in `tracker`: at most one for each run. */
const openTicketsOf = (tracker: ReturnType<typeof createFakeTracker>): Ticket[] => KEYS.flatMap((_key, index) => tracker.ticketOf(`FAKE-${index + 1}`) ?? []);

/** The owning board's real filing route over a fake tracker of its own, whose search answers every open ticket for any words, as a tracker that ranks by likeness does. */
function owningBoard() {
  const tracker = createFakeTracker();
  tracker.setFiling({ teams: ["B"], labels: { B: ["Ticket mode"] } });
  const source = { ...tracker, search: async (_text: string, searched?: SearchOptions) => (searched?.closed === true ? [] : openTicketsOf(tracker)) };
  const answer = async (request: ForwardRequest): Promise<ForwardAnswer> => {
    const [status, body] = (await trackerWriteRoute({ source, now: () => NOW }, { method: "POST", path: request.path, body: JSON.parse(request.body ?? "{}") })) ?? [404, {}];
    return { status, body: JSON.stringify(body) };
  };
  return { tracker, answer };
}

const allHeld = IDS.map((id) => [id, "moved"]);

test("HEY-420: three runs that word one defect differently in one pass cause one send, and all three are recorded under its ticket", async () => {
  const board = threeWordings();
  await board.pass();
  await board.pass();
  assert.equal(board.sent().length, 1);
  const [{ title, description, foundBy }] = board.sent();
  assert.equal(title, WORDINGS[0]);
  assert.deepEqual(description.split("\n").filter((line) => line.startsWith("Also found as")),
    [`Also found as "${WORDINGS[1]}" by X-2's worker`, `Also found as "${WORDINGS[2]}" by X-3's worker`]);
  assert.deepEqual(foundBy, [...KEYS]);
  assert.deepEqual(board.filedUnder(IDS), ["B-9", "B-9", "B-9"]);
  assert.deepEqual(board.held(), []);
});

test("HEY-420: the three wordings read in three separate passes leave one ticket on the owning board, with two comments", async () => {
  const owner = owningBoard();
  const board = boardOf({ answer: owner.answer });
  for (const [index, key] of KEYS.entries()) {
    board.found(key, WORDINGS[index]);
    await board.pass();
  }
  assert.equal(board.sent().length, 3);
  assert.equal(owner.tracker.ticketOf("FAKE-2"), undefined);
  assert.deepEqual(owner.tracker.comments.map(({ key, text }) => [key, text.split("\n", 1)[0]]), [["FAKE-1", `**${WORDINGS[1]}**`], ["FAKE-1", `**${WORDINGS[2]}**`]]);
  assert.deepEqual(board.filedUnder(IDS), ["FAKE-1", "FAKE-1", "FAKE-1"]);
});

testEach("HEY-420: these are sent separately", [
  { name: "two different defects", second: "the settings page shows a stale model list", repository: THEIRS },
  { name: "one wording for two repositories", second: WORDINGS[0], repository: OTHERS },
], async ({ second, repository }) => {
  const board = boardOf();
  board.found("X-1", WORDINGS[0]);
  board.found("X-2", second, repository);
  await board.pass();
  assert.deepEqual(board.sent().map(({ foundBy }) => foundBy).toSorted((a, b) => String(a).localeCompare(String(b))), [["X-1"], ["X-2"]]);
});

test("HEY-420: a group the owning board covers is recorded whole under the covering ticket", async () => {
  const board = threeWordings({ answer: async () => ({ status: 200, body: JSON.stringify({ key: "B-1", covered: true }) }) });
  await board.pass();
  assert.deepEqual(board.filedUnder(IDS), ["B-1", "B-1", "B-1"]);
  assert.deepEqual(board.held(), []);
});

test("HEY-420: a group the owning board refuses is held whole, left alone, then sent together again", async () => {
  const board = threeWordings({ answer: async () => ({ status: 502, body: JSON.stringify({ error: "no" }) }) });
  await board.pass();
  await board.pass();
  assert.equal(board.sent().length, 1);
  assert.deepEqual(board.held(), allHeld);
  assert.deepEqual(board.filedUnder(IDS), [undefined, undefined, undefined]);
  board.advance(QUIET_MS + 1);
  await board.pass();
  assert.deepEqual(board.sent().map(({ foundBy }) => foundBy), [[...KEYS], [...KEYS]]);
});

test("HEY-420: a group whose send got no answer is unconfirmed whole, held, and never sent again", async () => {
  const board = threeWordings({ answer: async () => { throw new Error("no answer"); } });
  await board.pass();
  board.advance(QUIET_MS + 1);
  await board.pass();
  assert.equal(board.sent().length, 1);
  assert.deepEqual(board.unconfirmed(), IDS);
  assert.deepEqual(board.held(), allHeld);
});

test("HEY-420: a group that no connection owns is held whole, with today's words, and nothing is sent", async () => {
  const board = boardOf({ connections: [] });
  for (const [index, key] of KEYS.entries()) board.found(key, WORDINGS[index], null);
  await board.pass();
  assert.deepEqual(board.sent(), []);
  assert.deepEqual(board.held(), allHeld);
  assert.deepEqual(board.reasons(), KEYS.map((key, index) => `${key}'s worker found "${WORDINGS[index]}" in agent-org, which moved to ${THEIRS}: not filed on this board`));
});

test("HEY-420: a member resting after a refusal holds its group until the rest ends, then they are sent together", async () => {
  let status = 502;
  const board = boardOf({ answer: async () => (status === 502 ? { status, body: JSON.stringify({ error: "no" }) } : FILED) });
  board.found("X-1", WORDINGS[0]);
  await board.pass();
  status = 200;
  board.found("X-2", WORDINGS[1]);
  await board.pass();
  assert.equal(board.sent().length, 1);
  assert.deepEqual(board.held(), allHeld.slice(0, 2));
  assert.deepEqual(board.reasons(), [
    `X-1's worker found "${WORDINGS[0]}": the board that owns ${THEIRS} did not take it at the last try`,
    `X-2's worker found "${WORDINGS[1]}": it waits to be sent with a finding of the same defect that the board that owns ${THEIRS} did not take at the last try`,
  ]);
  board.advance(QUIET_MS + 1);
  await board.pass();
  assert.deepEqual(board.sent()[1].foundBy, ["X-1", "X-2"]);
  assert.deepEqual(board.filedUnder(IDS.slice(0, 2)), ["B-9", "B-9"]);
});

test("HEY-420: a group a person released is sent without the runs that found it", async () => {
  const board = threeWordings();
  board.release(IDS[1]);
  await board.pass();
  assert.equal(board.sent().length, 1);
  assert.equal(board.sent()[0].title, WORDINGS[1]);
  assert.equal("foundBy" in board.sent()[0], false);
});
