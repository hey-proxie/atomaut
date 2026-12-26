// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake in memory, the board answers in process, and its state is a temporary directory; nothing is spawned and no network is reached
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { boardSignalsPath, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import type { SignalsFile, ErrorBody, KeyBody, TitleInput, NoteInput } from "./create-refused.types.ts";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const FILE = { title: "fix(board): a ticket", description: "Filed to check A11-535.", priority: "low", confirm: true };
const FILING = "/api/tracker/tickets";

/** A board over a fake tracker whose create is `create`, with its state in a fresh directory, and its signals as `GET /api/board-signals` answers them. */
function boardFiling(create: NonNullable<TicketSource["createTicket"]>) {
  const directory = temporaryDirectory("create-refused-");
  const tracker = createFakeTracker([fakeTicket("A11-1", { team: "A11" })]);
  const settings = parseTicketSettings({ clones: { "agent-org": "/r/agent-org" }, stateDir: directory, tickets: { port: 4747 } });
  const board = createBoard({ settings, source: { ...tracker, createTicket: create }, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), now: () => NOW, poolDeps: { ...programStandIns() } });
  const signals = async (): Promise<readonly BoardSignal[]> => {
    const [status, view] = await board.api("GET", "/api/board-signals", { body: {} });
    assert.equal(status, 200);
    return (view as SignalsFile).signals;
  };
  return { board, signals, dir: directory };
}

test("A11-535: a create the tracker refuses for its limit answers the tracker's refusal, and a tracker-full signal naming it is written at once, which needs_attention lists", async () => {
  const { board, signals } = boardFiling(() => Promise.reject(new Error("Linear answered 400: usage limit exceeded")));
  const [status, answer] = await board.api("POST", FILING, { body: FILE });
  assert.deepEqual([status, answer], [502, { error: "the tracker did not file the ticket: Linear answered 400: usage limit exceeded" }]);
  const written = await signals();
  assert.deepEqual(written.map(({ kind, since }) => [kind, since]), [["tracker-full", NOW]]);
  assert.equal(written[0].reason, "the tracker refused a new ticket: Linear answered 400: usage limit exceeded (not counted yet)");
  const items = attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, signals: written }, NOW);
  assert.deepEqual(items.map(({ kind, reason }) => [kind, reason]), [["tracker-full", written[0].reason]]);
});

test("A11-535: a create refused for another reason writes no signal, and a ticket filed after a refusal clears it", async () => {
  const filer = createFakeTracker();
  const refusing = { words: "Linear answered 400: Argument Validation Error" };
  const { board, signals } = boardFiling((input) => (refusing.words === "" ? filer.createTicket!(input) : Promise.reject(new Error(refusing.words))));
  const awaitedValueNext = await board.api("POST", FILING, { body: FILE });
  assert.equal(awaitedValueNext[0], 502);
  assert.deepEqual(await signals(), [], "only the limit's words are the limit");
  refusing.words = "usage limit exceeded";
  await board.api("POST", FILING, { body: FILE });
  const signalsResult = await signals();
  assert.equal(signalsResult.length, 1);
  refusing.words = "";
  const awaitedValueLater = await board.api("POST", FILING, { body: FILE });
  assert.equal(awaitedValueLater[0], 200);
  assert.deepEqual(await signals(), [], "the tracker takes tickets again");
});

test("HEY-273: a refused create, and a ticket filed after it, keep the checked runs' items", async () => {
  const filer = createFakeTracker();
  const refusing = { words: "usage limit exceeded" };
  const { board, signals, dir: directory } = boardFiling((input) => (refusing.words === "" ? filer.createTicket!(input) : Promise.reject(new Error(refusing.words))));
  setSignals(directory, "tracker-upkeep", [{ kind: "needs-you", key: "A11-9", target: "checked-run:A11-9", reason: "r", since: NOW, act: "a" }]);
  await board.api("POST", FILING, { body: FILE });
  const signalsResultNext = await signals();
  assert.deepEqual(signalsResultNext.map(({ kind }) => kind), ["tracker-full", "needs-you"]);
  refusing.words = "";
  await board.api("POST", FILING, { body: FILE });
  const signalsResultLater = await signals();
  assert.deepEqual(signalsResultLater.map(({ target }) => target), ["checked-run:A11-9"]);
});

test("A11-535: a record that cannot be written leaves the tracker's answer as it was, and says so in it", async () => {
  const refused = boardFiling(() => Promise.reject(new Error("usage limit exceeded")));
  writeFileSync(boardSignalsPath(refused.dir), "{ not json");
  const [status, answer] = await refused.board.api("POST", FILING, { body: FILE });
  assert.equal(status, 502);
  assert.match((answer as ErrorBody).error, /^the tracker did not file the ticket: usage limit exceeded; the board could not record it in tracker-upkeep\.json: /);
  const filer = createFakeTracker();
  const filed = boardFiling((input) => filer.createTicket!(input));
  writeFileSync(join(filed.dir, "tracker-upkeep.json"), "{ not json");
  const [okStatus, okAnswer] = await filed.board.api("POST", FILING, { body: FILE });
  assert.equal(okStatus, 200, "the ticket was filed, and the answer says so");
  assert.deepEqual([(okAnswer as KeyBody).key, (okAnswer as TitleInput).title], ["FAKE-1", FILE.title]);
  assert.match((okAnswer as NoteInput).note, /^the board could not record it in tracker-upkeep\.json: /);
});
