// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake in memory; the only server is a fake owning board on 127.0.0.1 for the length of a test
/**
 * HEY-138: one call moves a queued run of a moved repository to the board that owns it, and the server's own routes reach that board.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { serveFakeBoard } from "../../mcp/fake-board.test.support.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { Connection } from "../connections.ts";
import type { Entry, Queue, RepoHold } from "../queue/queue-entries-and-outcomes.ts";
import { planDone } from "../queue/queue-transitions.ts";
import type { ForwardAnswer, ForwardRequest } from "../remote-proxy.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings.ts";
import type { TicketSource } from "../source.ts";
import { moveRoute, type MoveRouteDeps } from "./move-route.ts";

const NOW = new Date(2026, 11, 16, 12).getTime();
const MOVED_TO = "hey-proxie/atomaut";
const TRANSFER: RepoHold = { kind: "transfer", reason: "moved", since: 1, configured: "a11ign/agent-org", movedTo: MOVED_TO };
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: [MOVED_TO] };
const FILED = { status: 200, body: JSON.stringify({ key: "B-9", url: "https://tracker.example.invalid/B-9" }) };
const DESCRIPTION = "## Problem\n\nIt is red.\n\n## Decisions (the chairman, 2026-12-15)\n\n* **Decision:** keep it small\n";
const HELD = { ticket: { key: "X-1" }, phase: "queued", repos: ["agent-org"] } as unknown as Entry;

const seed = () => createFakeTracker([fakeTicket("X-1", { team: "X", title: "Fix the red test", description: DESCRIPTION, priority: 2 })]);

/** What a test changes of its board: the run, the connections, what the owning board answers, operations of the tracker, and the pool's Remove. */
type Options = Readonly<{ entry?: Entry; connections?: readonly Connection[]; answer?: () => Promise<ForwardAnswer>; over?: Partial<TicketSource>; remove?: MoveRouteDeps["remove"] }>;

/**
 * The route over a queue holding one run of the moved agent-org.
 *
 * @param options what the test changes
 */
function boardOf(options: Options = {}) {
  const tracker = seed();
  let queue = { entries: [options.entry ?? HELD], repoHolds: { "agent-org": TRANSFER } } as unknown as Queue;
  const sent: ForwardRequest[] = [];
  const woken: number[] = [];
  const source = { ...tracker, ...options.over } as TicketSource;
  const deps: MoveRouteDeps = {
    store: { get: () => queue, set: (next) => { queue = next; } },
    source,
    now: () => NOW,
    remove: options.remove ?? (async (key) => { queue = { ...queue, entries: queue.entries.filter((entry) => entry.ticket.key !== key) }; }),
    wake: () => { woken.push(1); },
    owning: {
      read: () => ({ connections: options.connections ?? [OWNER], refusal: null, migrated: null }),
      connect: () => ({ reach: async () => ({ key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }), close: () => {} }),
      forward: async (_target, request) => {
        sent.push(request);
        return (options.answer ?? (async () => FILED))();
      },
    },
  };
  const move = async (body: Record<string, unknown> = { confirm: true, who: "the chairman" }, key = "X-1") => {
    const answer = await moveRoute(deps, { method: "POST", path: `/api/tracker/${key}/move`, body });
    assert.ok(answer);
    return answer;
  };
  const untouched = () => tracker.ticketOf("X-1")?.status === "Todo" && tracker.comments.length === 0 && queue.entries.length === 1;
  return { deps, tracker, sent, woken, move, untouched, entries: () => queue.entries };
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
  { name: "of a key that is not on the queue", options: {}, body: { confirm: true }, key: "X-7", status: 409, said: /^X-7 is not a queued run of a moved repository: nothing was moved$/ },
  { name: "of a running run", options: { entry: { ...HELD, phase: "running" } as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /not a queued run of a moved repository/ },
  { name: "of a run whose repository did not move", options: { entry: { ...HELD, repos: ["plugin"] } as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /not a queued run of a moved repository/ },
  { name: "with no connection that owns the repository", options: { connections: [] }, body: { confirm: true }, key: "X-1", status: 409, said: /^agent-org moved to hey-proxie\/atomaut: nothing was moved; file it on the board that owns hey-proxie\/atomaut, or add "hey-proxie\/atomaut" to the repos/ },
  { name: "of a ticket the tracker lacks", options: { over: { read: async () => null } }, body: { confirm: true }, key: "X-1", status: 404, said: /^the tracker has no ticket X-1: nothing was moved$/ },
  { name: "of a ticket that cannot be read", options: { over: { read: async () => { throw new Error("tracker down"); } } }, body: { confirm: true }, key: "X-1", status: 503, said: /^could not read X-1 from the tracker \(tracker down\): nothing was moved$/ },
  { name: "of a run with a pull request open", options: { entry: { ...HELD, review: [{ repo: "a11ign/agent-org", url: "https://code.example.invalid/pull/7" }] } as Entry }, body: { confirm: true }, key: "X-1", status: 409,
    said: /^X-1 has an open pull request \(https:\/\/code\.example\.invalid\/pull\/7\), and cancelling its ticket would drop the run that answers for that work: nothing was moved$/ },
  { name: "of a run stacked on a step's open pull request", options: { entry: { ...HELD, stepBase: { step: 1, repo: "r", url: "https://code.example.invalid/pull/8", branch: "b", head: null } } as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /open pull request \(https:\/\/code\.example\.invalid\/pull\/8\)/ },
  { name: "of a run with plan steps merged", options: { entry: { ...HELD, steps: [{ prs: [] }] } as unknown as Entry }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1 has plan steps already merged/ },
  { name: "on a tracker that cannot move a ticket", options: { over: { setState: undefined } }, body: { confirm: true }, key: "X-1", status: 409, said: /^this instance's tracker cannot comment on X-1 and move its state: nothing was moved$/ },
  { name: "of a ticket closed already", options: { over: { read: async () => ({ ...fakeTicket("X-1"), status: "Canceled", statusType: "canceled" }) } }, body: { confirm: true }, key: "X-1", status: 409, said: /^X-1 is closed already \(Canceled\): nothing was moved; remove it from the queue$/ },
], async ({ options, body, key, status, said }) => {
  const board = boardOf(options as Options);
  const [answered, answer] = await board.move(body, key);
  assert.equal(answered, status);
  assert.match((answer as { error: string }).error, said);
  assert.deepEqual(board.sent, []);
  assert.equal(board.untouched(), true);
});

test("HEY-138: the owning board's refusal is a 502 with its words, and nothing is changed here", async () => {
  const board = boardOf({ answer: async () => ({ status: 502, body: JSON.stringify({ error: "no label" }) }) });
  assert.deepEqual(await board.move(), [502, { error: "atomaut did not file it: no label; nothing was changed on X-1" }]);
  assert.equal(board.untouched(), true);
});

test("HEY-138: a step that fails after the filing is answered with the new key, and the same call again finishes it without filing twice", async () => {
  let fails = true;
  const tracker = seed();
  const board = boardOf({ over: { comment: async (key, body) => {
    if (fails) throw new Error("comments are down");
    await tracker.comment!(key, body);
  } } });
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, done: [], failed: "comment: comments are down" }]);
  assert.equal(board.untouched(), true);
  fails = false;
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
  assert.equal(board.untouched(), true);
});

test("HEY-138: a state the team does not have stops at that step, and a second call with one it has finishes the move", async () => {
  const board = boardOf();
  const [status, answer] = await board.move({ confirm: true, state: "Moved away" });
  assert.equal(status, 200);
  assert.match((answer as { failed: string }).failed, /^state: /);
  assert.deepEqual((answer as { done: string[] }).done, ["comment", "decision"]);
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
  let busy = true;
  const states: string[] = [];
  const tracker = seed();
  const board: ReturnType<typeof boardOf> = boardOf({
    over: { setState: async (key, state) => { states.push(state); return tracker.setState!(key, state); } },
    remove: async () => {
      if (busy) throw new Error("the pool is busy");
      board.deps.store.set({ ...board.deps.store.get(), entries: [] });
    },
  });
  assert.deepEqual(await board.move({ confirm: true, state: "Duplicate" }), [200, { key: "X-1", filed: FILED_AS, done: ["comment", "decision", "state"], failed: "remove: the pool is busy" }]);
  busy = false;
  assert.deepEqual(await board.move(), [200, { key: "X-1", filed: FILED_AS, state: "Duplicate", done: DONE }]);
  assert.deepEqual(states, ["Duplicate"]);
  assert.deepEqual(board.entries(), []);
});

test("HEY-138: a second call while the first is still filing is refused, so the ticket is filed once", async () => {
  let answer: (value: ForwardAnswer) => void = () => {};
  const board = boardOf({ answer: () => new Promise((resolve) => { answer = resolve; }) });
  const first = board.move();
  assert.deepEqual(await board.move(), [409, { error: "X-1 is being moved: wait for that call to answer" }]);
  await new Promise<void>((done) => setImmediate(done));
  answer(FILED);
  assert.equal((await first)[0], 200);
  assert.equal(board.sent.length, 1);
});

/**
 * Run `act` with `connections.json` naming `port` as the board that owns the moved repository, under a config directory of the test's own.
 *
 * @param port the fake owning board's port
 * @param key its key
 * @param act what runs while the file is there
 */
async function withConnectionTo(port: number, key: string, act: () => Promise<void>): Promise<void> {
  const config = tmpDir("moved-config-");
  mkdirSync(join(config, "agent-org"), { recursive: true });
  writeFileSync(join(config, "key"), `${key}\n`, { mode: 0o600 });
  writeFileSync(join(config, "agent-org", "connections.json"), JSON.stringify({ atomaut: { https: `http://127.0.0.1:${port}`, keyFile: join(config, "key"), repos: [MOVED_TO] } }));
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = config;
  await act().finally(() => restoreConfigHome(before));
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

/** A board's server over a tracker and a queue holding the run of the moved agent-org, with a pool that only records what it is asked to remove. */
function servedBoard() {
  const dir = tmpDir("moved-server-");
  const tracker = seed();
  const settings = parseTicketSettings({ clones: { "agent-org": "/r/agent-org" }, stateDir: dir, tickets: {} });
  writeFileSync(join(dir, "queue.json"), JSON.stringify({ entries: [HELD], repoHolds: { "agent-org": TRANSFER }, max: 1, paused: true }));
  const removed: string[] = [];
  const pool = { tick: async () => {}, remove: async (ticket: string) => { removed.push(ticket); } };
  const { api } = createBoard({ settings, source: tracker, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(dir, "queue.json"), choicePath: join(dir, "choice.json"), pool: pool as never, now: () => NOW });
  return { api, tracker, removed };
}

test("HEY-138: the board's server sends file_ticket's repo and the move to the board connections.json names", async () => {
  const key = "b".repeat(48);
  const owner = await serveFakeBoard({ "POST /api/tracker/tickets": { key: "B-9", url: "https://tracker.example.invalid/B-9" } }, key);
  const { api, tracker, removed } = servedBoard();
  await withConnectionTo(owner.port, key, async () => {
    assert.deepEqual(await api("POST", "/api/tracker/tickets", { title: "t", description: "d", repo: "agent-org", confirm: true }),
      [200, { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut", movedTo: MOVED_TO }]);
    const [status, answer] = await api("POST", "/api/tracker/X-1/move", { confirm: true });
    assert.deepEqual([status, (answer as { done: string[] }).done], [200, DONE]);
  }).finally(owner.close);
  assert.deepEqual(owner.calls.map(({ path, body }) => `${path} ${String(body?.title)}`), ["/api/tracker/tickets t", "/api/tracker/tickets Fix the red test"]);
  assert.deepEqual(removed, ["X-1"]);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

test("HEY-138: a plan written for a run already filed elsewhere keeps the ticket it was filed as, so a move never files it again", () => {
  const queue = { entries: [{ ...HELD, refiled: FILED_AS }] } as unknown as Queue;
  assert.deepEqual(planDone(queue, "X-1", { now: NOW }).entries[0].refiled, FILED_AS);
});
