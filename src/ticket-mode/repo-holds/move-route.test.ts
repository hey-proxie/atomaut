// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake in memory; the only server is a fake owning board on 127.0.0.1 for the length of a test
/**
 * HEY-138, HEY-318: one call moves a ticket of another board's repository to that board, and the server's own routes reach that board.
 */
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { serveFakeBoard } from "../../mcp/board/fake-board.test.support.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { Entry, Queue, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { planDone } from "../queue/queue-transitions.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { moveRoute } from "./move-route.ts";
import type { Connection } from "../remote-access/connections.types.ts";
import type { ErrorAnswer, ForwardAnswer, ForwardRequest } from "../remote-access/remote-proxy.types.ts";
import type { FiledAnswer, MoveBoardOptions, MoveRouteDependencies, Ran, WhileConnected } from "./move-route.types.ts";
import assert from "node:assert/strict";

const NOW = new Date(2026, 11, 16, 12).getTime();
const MOVED_TO = "hey-proxie/atomaut";
const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: 1, configured: "a11ign/agent-org", movedTo: MOVED_TO };
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: [MOVED_TO] };
const FILED = { status: 200, body: JSON.stringify({ key: "B-9", url: "https://tracker.example.invalid/B-9" }) };
const DESCRIPTION = "## Problem\n\nIt is red.\n\n## Decisions (the chairman, 2026-12-15)\n\n* **Decision:** keep it small\n";
const HELD = { ticket: { key: "X-1" }, phase: "queued", repos: ["agent-org"] } as unknown as Entry;
const PARKED = { ticket: { key: "X-1" }, phase: "finished", repos: ["plugin"], workspace: "w1", movedFrom: { from: "Todo", to: "In Progress" }, outcome: { kind: "needs-human", reason: "no access" } } as unknown as Entry;

const seed = (description = DESCRIPTION) => createFakeTracker([fakeTicket("X-1", { team: "X", title: "Fix the red test", description, priority: 2 })]);

/**
 * The route over a queue holding one run of the moved agent-org, or the run a test gives.
 *
 * @param options what the test changes
 */
function boardOf(options: MoveBoardOptions = {}) {
  const tracker = seed(options.description);
  const stateDirectory = temporaryDirectory("moved-route-");
  const dismissed: (Entry | undefined)[] = [];
  const starts: string[] = [];
  const publish = options.publish === true ? { publish: { keys: ["X-1"], phase: "running" } } : {};
  let queue = { entries: options.noEntry === true ? [] : [options.entry ?? HELD], repoHolds: options.unheld === true ? {} : { "agent-org": TRANSFER }, ...publish } as unknown as Queue;
  const sent: ForwardRequest[] = [];
  const woken: number[] = [];
  const source = { ...tracker, ...options.over } as TicketSource;
  const dependencies: MoveRouteDependencies = {
    store: { get: () => queue, set: (next) => { queue = next; } },
    source,
    now: () => NOW,
    remove: options.remove ?? (async (key) => { queue = { ...queue, entries: queue.entries.filter((entry) => entry.ticket.key !== key) }; }),
    dismiss: async (key) => {
      dismissed.push(queue.entries.find((entry) => entry.ticket.key === key));
      queue = { ...queue, entries: queue.entries.filter((entry) => entry.ticket.key !== key) };
    },
    wake: () => { woken.push(1); },
    holdStart: (key) => {
      starts.push(`hold ${key}`);
      return () => { starts.push(`release ${key}`); };
    },
    stateDir: stateDirectory,
    owning: {
      read: () => ({ connections: options.connections ?? [OWNER], refusal: null, migrated: null }),
      connect: () => ({ reach: async () => ({ key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }), close: () => {} }),
      forward: async (_target, request) => {
        sent.push(request);
        return (options.answer ?? (async () => FILED))();
      },
    },
  };
  const move = async (body?: Record<string, unknown>, key = "X-1") => {
    const answer = await moveRoute(dependencies, { method: "POST", path: `/api/tracker/${key}/move`, body: body ?? { confirm: true, who: "the chairman" } });
    assert.ok(answer);
    return answer;
  };
  const record = join(stateDirectory, "moved-tickets.json");
  const records = (): unknown => (existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : {});
  const runs = options.noEntry === true ? 0 : 1;
  const isUntouched = () => tracker.ticketOf("X-1")?.status === "Todo" && tracker.comments.length === 0 && queue.entries.length === runs;
  return { deps: dependencies, tracker, sent, woken, starts, dismissed, records, move, isUntouched, entries: () => queue.entries };
}

const DONE = ["comment", "decision", "state", "remove"];
const FILED_AS = { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut", repo: "agent-org", movedTo: MOVED_TO };

test("HEY-138: a held queued run is filed on the owning board, commented, cancelled with a Decisions entry and taken off the queue", async () => {
  const board = boardOf();
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, state: "Canceled", done: DONE }]);
  assert.deepEqual(board.sent.map(({ method, path }) => `${method} ${path}`), ["POST /api/tracker/tickets"]);
  assert.deepEqual(JSON.parse(board.sent[0].body ?? ""), { title: "Fix the red test", priority: "high", who: "the chairman", confirm: true,
    description: `Moved from this board's X-1 (https://tracker.example.invalid/X-1): agent-org moved to ${MOVED_TO}.\n\n${DESCRIPTION}` });
  assert.deepEqual(board.tracker.comments, [{ key: "X-1", text: "Moved to B-9 on atomaut: https://tracker.example.invalid/B-9" }]);
  assert.equal(board.tracker.ticketOf("X-1")?.status, "Canceled");
  assert.match(board.tracker.ticketOf("X-1")?.description ?? "", /## Decisions \(the chairman, 2026-12-16\)\n\n\* \*\*Decision:\*\* Moved to B-9 on atomaut: agent-org moved to hey-proxie\/atomaut/);
  assert.deepEqual(board.entries(), []);
  assert.equal(board.woken.length, 1);
});

testEach("a move that cannot start sends nothing and changes nothing here", [
  { name: "without confirm", options: {}, body: {}, key: "X-1", status: 400, said: /needs confirm: true/ },
  { name: "with a state of two lines", options: {}, body: { confirm: true, state: "a\nb" }, key: "X-1", status: 400, said: /^state must be the name of a state/ },
  { name: "of a key the tracker and the queue lack", options: {}, body: { confirm: true }, key: "X-7", status: 404, said: /^the tracker has no ticket X-7: nothing was moved$/ },
  { name: "of a running run", options: { entry: { ...HELD, phase: "running" } as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1 is running: stop its run first: nothing was moved$/ },
  { name: "of a starting run", options: { entry: { ...HELD, phase: "starting" } as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1 is starting: stop its run first/ },
  { name: "with a repo that is no owner/name", options: {}, body: { confirm: true, repo: "atomaut" }, key: "X-1", status: 400, said: /^repo must be a repository as owner\/name$/ },
  { name: "with a repo no connection lists", options: {}, body: { confirm: true, repo: "a11ign/other" }, key: "X-1", status: 409, said: /^no connection lists a11ign\/other: nothing was moved; file it on the board that owns a11ign\/other, or add "a11ign\/other" to the repos/ },
  { name: "of a text that names no listed repository", options: { noEntry: true }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1's title and description name no repository that a connection lists: nothing was moved; call again with repo \(owner\/name\)$/ },
  { name: "of a text that names two listed repositories", options: { noEntry: true, description: `In ${MOVED_TO} and hey-proxie/plugin.`, connections: [{ ...OWNER, repos: [MOVED_TO, "hey-proxie/plugin"] } as Connection] }, body: { confirm: true }, key: "X-1", status: 409,
    said: /^X-1's title and description name more than one repository that a connection lists \(hey-proxie\/atomaut, hey-proxie\/plugin\)/ },
  { name: "with the key spelled otherwise than the tracker does", options: { entry: { ...HELD, phase: "running" } as Entry, over: { read: async () => fakeTicket("X-1") } }, body: { confirm: true, repo: MOVED_TO }, key: "x-1", status: 409,
    said: /^the tracker calls x-1 X-1: nothing was moved; call again with X-1$/ },
  { name: "of a queued talk session", options: { entry: { ...HELD, talk: true } as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1 has a talk session queued: remove it first/ },
  { name: "of a finished run being published", options: { entry: PARKED, publish: true }, body: { confirm: true, repo: MOVED_TO }, key: "X-1", status: 409, said: /^X-1's pull requests are being published/ },
  { name: "of a finished run with a pull request open", options: { entry: { ...PARKED, review: [{ repo: "a11ign/agent-org", url: "https://code.example.invalid/pull/7" }] } as Entry }, body: { confirm: true, repo: MOVED_TO }, key: "X-1", status: 409, said: /^X-1 has an open pull request/ },
  { name: "with no connection that owns the repository", options: { connections: [] }, body: { confirm: true }, key: "X-1", status: 409, said: /^agent-org moved to hey-proxie\/atomaut: nothing was moved; file it on the board that owns hey-proxie\/atomaut, or add "hey-proxie\/atomaut" to the repos/ },
  { name: "of a ticket the tracker lacks", options: { over: { read: async () => null } }, body: { confirm: true }, key: "X-1", status: 404, said: /^the tracker has no ticket X-1: nothing was moved$/ },
  { name: "of a ticket that cannot be read", options: { over: { read: async () => { throw new Error("tracker down"); } } }, body: { confirm: true }, key: "X-1", status: 503, said: /^could not read X-1 from the tracker \(tracker down\): nothing was moved$/ },
  { name: "of a run with a pull request open", options: { entry: { ...HELD, review: [{ repo: "a11ign/agent-org", url: "https://code.example.invalid/pull/7" }] } as Entry }, body: { confirm: true }, key: "X-1", status: 409,
    said: /^X-1 has an open pull request \(https:\/\/code\.example\.invalid\/pull\/7\), and cancelling its ticket would drop the run that answers for that work: nothing was moved$/ },
  { name: "of a run stacked on a step's open pull request", options: { entry: { ...HELD, stepBase: { step: 1, repo: "r", url: "https://code.example.invalid/pull/8", branch: "b", head: null } } as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /open pull request \(https:\/\/code\.example\.invalid\/pull\/8\)/ },
  { name: "of a run with plan steps merged", options: { entry: { ...HELD, steps: [{ prs: [] }] } as unknown as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1 has plan steps already merged/ },
  { name: "on a tracker that cannot move a ticket", options: { over: { setState: undefined } }, body: { confirm: true }, key: "X-1", status: 409, said: /^this instance's tracker cannot comment on X-1 and move its state: nothing was moved$/ },
  { name: "of a ticket closed already", options: { over: { read: async () => ({ ...fakeTicket("X-1"), status: "Canceled", statusType: "canceled" }) } }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1 is closed already \(Canceled\): nothing was moved; take its run off the board$/ },
], async ({ options, body, key, status, said }) => {
  const board = boardOf(options as MoveBoardOptions);
  const [answered, answer] = await board.move(body, key);
  assert.equal(answered, status);
  assert.match((answer as ErrorAnswer).error, said);
  assert.deepEqual(board.sent, []);
  assert.deepEqual(board.records(), {});
  assert.equal(board.isUntouched(), true);
});

test("HEY-138: the owning board's refusal is a 502 with its words, and nothing is changed here", async () => {
  const board = boardOf({ answer: async () => ({ status: 502, body: JSON.stringify({ error: "no label" }) }) });
  assert.deepEqual(await board.move(), [502, { error: "atomaut did not file it: no label; nothing was changed on X-1" }]);
  assert.equal(board.isUntouched(), true);
});

test("HEY-138: a step that fails after the filing is answered with the new key, and the same call again finishes it without filing twice", async () => {
  let isFailing = true;
  const tracker = seed();
  const board = boardOf({ over: { comment: async (key, body) => {
    if (isFailing) throw new Error("comments are down");
    await tracker.comment!(key, body);
  } } });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, done: [], failed: "comment: comments are down" }]);
  assert.equal(board.isUntouched(), true);
  isFailing = false;
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, state: "Canceled", done: DONE }]);
  assert.equal(board.sent.length, 1);
  assert.equal(tracker.comments.length, 1);
  assert.deepEqual(board.entries(), []);
});

test("HEY-138: a run that started while its ticket was being filed is not cancelled under its worker", async () => {
  const board: ReturnType<typeof boardOf> = boardOf({ answer: async () => {
    const queue = board.deps.store.get();
    board.deps.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, phase: "running" })) });
    return FILED;
  } });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, done: [], byHand: true, failed: "X-1 started while it was being filed: stop its run, cancel X-1 and remove it by hand" }]);
  assert.equal(board.isUntouched(), true);
});

test("HEY-138: a state the team does not have stops at that step, and a second call with one it has finishes the move", async () => {
  const board = boardOf();
  const [status, answer] = await board.move({ confirm: true, state: "Moved away" });
  assert.equal(status, 200);
  assert.match((answer as Ran).failed ?? "", /^state: /);
  assert.deepEqual((answer as Ran).done, ["comment", "decision"]);
  assert.equal(board.entries().length, 1);
  await board.move({ confirm: true, state: "Duplicate" });
  assert.equal(board.tracker.ticketOf("X-1")?.status, "Duplicate");
  assert.equal(board.sent.length, 1);
  assert.deepEqual(board.entries(), []);
});

test("HEY-138: a call that finishes a move writes no second comment, and no second Decisions entry under one added in between", async () => {
  const board = boardOf();
  await board.move({ confirm: true, state: "Moved away" });
  const between = `${board.tracker.ticketOf("X-1")?.description}\n* **Decision:** keep the old branch\n`;
  await board.tracker.updateTicketText!("X-1", { description: between });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, state: "Canceled", done: DONE }]);
  assert.equal(board.tracker.comments.length, 1);
  assert.equal(board.tracker.ticketOf("X-1")?.description, between);
});

test("HEY-138: after a Remove that failed, the next call only removes, and says the state the first call left the ticket in", async () => {
  let isBusy = true;
  const states: string[] = [];
  const tracker = seed();
  const board: ReturnType<typeof boardOf> = boardOf({
    over: { setState: async (key, state) => { states.push(state); return tracker.setState!(key, state); } },
    remove: async () => {
      if (isBusy) throw new Error("the pool is busy");
      board.deps.store.set({ ...board.deps.store.get(), entries: [] });
    },
  });
  assert.deepEqual(await board.move({ confirm: true, state: "Duplicate" }), [200, { key: "X-1", filed: FILED_AS, done: ["comment", "decision", "state"], failed: "remove: the pool is busy" }]);
  isBusy = false;
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, state: "Duplicate", done: DONE }]);
  assert.deepEqual(states, ["Duplicate"]);
  assert.deepEqual(board.entries(), []);
});

test("HEY-138: a second call while the first is still filing is refused, so the ticket is filed once", async () => {
  const pending = Promise.withResolvers<ForwardAnswer>();
  const board = boardOf({ answer: () => pending.promise });
  const first = board.move();
  assert.deepEqual(await board.move(), [409, { error: "X-1 is being moved: wait for that call to answer" }]);
  await new Promise<void>((done) => setImmediate(done));
  pending.resolve(FILED);
  const [firstStatus] = await first;
  assert.equal(firstStatus, 200);
  assert.equal(board.sent.length, 1);
});

const NAMED = `${DESCRIPTION}\nThe fault is in ${MOVED_TO}.\n`;
const OWNED_AS = { ...FILED_AS, repo: MOVED_TO };

test("HEY-318: a ticket with no run whose text names another board's repository is filed there with its text and decisions, commented and cancelled here", async () => {
  const board = boardOf({ unheld: true, noEntry: true, description: NAMED });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: OWNED_AS, state: "Canceled", done: ["comment", "decision", "state"] }]);
  assert.equal(JSON.parse(board.sent[0].body ?? "").description, `Moved from this board's X-1 (https://tracker.example.invalid/X-1): ${MOVED_TO} belongs to atomaut.\n\n${NAMED}`);
  assert.deepEqual(board.tracker.comments, [{ key: "X-1", text: "Moved to B-9 on atomaut: https://tracker.example.invalid/B-9" }]);
  assert.match(board.tracker.ticketOf("X-1")?.description ?? "", /\*\*Decision:\*\* Moved to B-9 on atomaut: hey-proxie\/atomaut belongs to atomaut/);
  assert.equal(board.tracker.ticketOf("X-1")?.status, "Canceled");
  assert.deepEqual(board.records(), {});
});

test("HEY-318: no run of the ticket starts while it is moved", async () => {
  const board: ReturnType<typeof boardOf> = boardOf({ answer: async () => {
    assert.deepEqual(board.starts, ["hold X-1"]);
    return FILED;
  } });
  await board.move();
  assert.deepEqual(board.starts, ["hold X-1", "release X-1"]);
});

test("HEY-318: a queued run removed after a failed step does not have its ticket filed twice", async () => {
  const board = boardOf();
  await board.move({ confirm: true, state: "Moved away" });
  await board.deps.remove("X-1");
  const [status] = await board.move();
  assert.equal(status, 200);
  assert.equal(board.sent.length, 1);
  assert.equal(board.tracker.comments.length, 1);
});

test("HEY-318: a run that opened a pull request since the ticket was filed elsewhere keeps the ticket here", async () => {
  const board = boardOf();
  await board.move({ confirm: true, state: "Moved away" });
  const queue = board.deps.store.get();
  board.deps.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, phase: "finished", review: [{ repo: "a11ign/agent-org", url: "https://code.example.invalid/pull/7" }] }) as Entry) });
  const [status, answer] = await board.move();
  assert.equal(status, 409);
  assert.match((answer as ErrorAnswer).error, /^X-1 has an open pull request .*: nothing more was done; it is already filed as B-9 on atomaut$/);
  assert.equal(board.entries().length, 1);
});

test("HEY-318: the repo a call names is used, whatever the text says", async () => {
  const board = boardOf({ unheld: true, noEntry: true });
  const [status, answer] = await board.move({ confirm: true, repo: MOVED_TO });
  assert.deepEqual([status, (answer as FiledAnswer).filed], [200, OWNED_AS]);
});

test("HEY-318: a queued run whose repository did not move is moved for the repository its text names, and removed", async () => {
  const board = boardOf({ unheld: true, entry: { ...HELD, repos: ["plugin"] } as Entry, description: NAMED });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: OWNED_AS, state: "Canceled", done: DONE }]);
  assert.deepEqual(board.entries(), []);
});

test("HEY-318: a parked run is moved and dismissed, without the record that would put its ticket back", async () => {
  const board = boardOf({ unheld: true, entry: PARKED, description: NAMED });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: OWNED_AS, state: "Canceled", done: DONE }]);
  assert.equal(board.dismissed.length, 1);
  assert.equal(board.dismissed[0]?.movedFrom, undefined);
  assert.deepEqual(board.entries(), []);
  assert.deepEqual(board.records(), {});
});

testEach("HEY-318: a step that fails after the filing is finished by the same call again, which files nothing twice", [
  { name: "with no run", noEntry: true, done: ["comment", "decision", "state"] },
  { name: "with a parked run", entry: PARKED, done: DONE },
], async ({ entry, noEntry, done }) => {
  let isFailing = true;
  const tracker = seed(NAMED);
  const board = boardOf({ unheld: true, entry, noEntry, over: { ...tracker, setState: async (key, state) => {
    if (isFailing) throw new Error("states are down");
    return tracker.setState!(key, state);
  } } });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: OWNED_AS, done: ["comment", "decision"], failed: "state: states are down" }]);
  assert.deepEqual(board.records(), { "X-1": { ...OWNED_AS, progress: { done: ["comment", "decision"] } } });
  isFailing = false;
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: OWNED_AS, state: "Canceled", done }]);
  assert.equal(board.sent.length, 1);
  assert.equal(tracker.comments.length, 1);
  assert.deepEqual(board.records(), {});
});

/**
 * A fake owning board that closes when the scope that holds it ends.
 *
 * @param board the board the test serves
 */
const closedWhenDone = <T extends Pick<Awaited<ReturnType<typeof serveFakeBoard>>, "close">>(board: T): T & AsyncDisposable =>
  Object.assign(board, { [Symbol.asyncDispose]: async () => { await board.close(); } });

/**
 * Run `act` with `connections.json` naming `port` as the board that owns the moved repository, under a config directory of the test's own.
 *
 * @param port the fake owning board's port
 * @param key its key
 * @param act what runs while the file is there
 */
async function withConnectionTo(port: number, key: string, act: WhileConnected): Promise<void> {
  const config = temporaryDirectory("moved-config-");
  mkdirSync(join(config, "agent-org"), { recursive: true });
  writeFileSync(join(config, "key"), `${key}\n`, { mode: 0o600 });
  writeFileSync(join(config, "agent-org", "connections.json"), JSON.stringify({ atomaut: { https: `http://127.0.0.1:${port}`, keyFile: join(config, "key"), repos: [MOVED_TO] } }));
  await withConfigHome(config, act);
}

/**
 * Run `act` with `XDG_CONFIG_HOME` set to `config`, and put back what it was.
 *
 * @param config the configuration directory
 * @param act what runs while it is set
 */
async function withConfigHome(config: string, act: WhileConnected): Promise<void> {
  const before = process.env.XDG_CONFIG_HOME;
  try {
    process.env.XDG_CONFIG_HOME = config;
    await act();
  } finally {
    restoreConfigHome(before);
  }
}

/**
 * Put `XDG_CONFIG_HOME` back as it was.
 *
 * @param before its value then, undefined when it was not set
 */
function restoreConfigHome(before: string | undefined): void {
  if (before === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = before;
}

/**
 * A board's server over a tracker and a queue holding one run, with a pool that only records what it is asked to remove or dismiss.
 *
 * @param entry the run, of the moved agent-org unless the test gives another
 */
function servedBoard(entry: Entry = HELD) {
  const directory = temporaryDirectory("moved-server-");
  const tracker = seed();
  const settings = parseTicketSettings({ clones: { "agent-org": "/r/agent-org" }, stateDir: directory, tickets: {} });
  writeFileSync(join(directory, "queue.json"), JSON.stringify({ entries: [entry], repoHolds: { "agent-org": TRANSFER }, max: 1, paused: true }));
  const removed: string[] = [];
  const pool = { tick: async () => {}, remove: async (ticket: string) => { removed.push(ticket); }, dismiss: async (ticket: string) => { removed.push(`dismissed ${ticket}`); } };
  const { api } = createBoard({ settings, source: tracker, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool: pool as never, now: () => NOW });
  return { api, tracker, removed, dir: directory };
}

test("HEY-138: the board's server sends file_ticket's repo and the move to the board connections.json names", async () => {
  const key = "b".repeat(48);
  await using owner = closedWhenDone(await serveFakeBoard({ "POST /api/tracker/tickets": { key: "B-9", url: "https://tracker.example.invalid/B-9" } }, key));
  const { api, tracker, removed } = servedBoard();
  await withConnectionTo(owner.port, key, async () => {
    assert.deepEqual(await api("POST", "/api/tracker/tickets", { body: { title: "t", description: "d", repo: "agent-org", confirm: true } }),
      [200, { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut", movedTo: MOVED_TO }]);
    const [status, answer] = await api("POST", "/api/tracker/X-1/move", { body: { confirm: true } });
    assert.deepEqual([status, (answer as Ran).done], [200, DONE]);
  });
  assert.deepEqual(owner.calls.map(({ path, body }) => `${path} ${String(body?.title)}`), ["/api/tracker/tickets t", "/api/tracker/tickets Fix the red test"]);
  assert.deepEqual(removed, ["X-1"]);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

test("HEY-318: the board's server keeps an unfinished move in its state directory, and dismisses the parked run it moved", async () => {
  const key = "c".repeat(48);
  await using owner = closedWhenDone(await serveFakeBoard({ "POST /api/tracker/tickets": { key: "B-9", url: "https://tracker.example.invalid/B-9" } }, key));
  const { api, removed, dir } = servedBoard(PARKED);
  await withConnectionTo(owner.port, key, async () => {
    await api("POST", "/api/tracker/X-1/move", { body: { confirm: true, repo: MOVED_TO, state: "Moved away" } });
    assert.match(readFileSync(join(dir, "moved-tickets.json"), "utf8"), /"B-9"/);
    const [status, answer] = await api("POST", "/api/tracker/X-1/move", { body: { confirm: true } });
    assert.deepEqual([status, (answer as Ran).done], [200, DONE]);
  });
  assert.deepEqual(removed, ["dismissed X-1"]);
  assert.equal(owner.calls.length, 1);
});

test("HEY-138: a plan written for a run already filed elsewhere keeps the ticket it was filed as, so a move never files it again", () => {
  const queue = { entries: [{ ...HELD, refiled: FILED_AS }] } as unknown as Queue;
  assert.deepEqual(planDone(queue, "X-1", { now: NOW }).entries[0].refiled, FILED_AS);
});
