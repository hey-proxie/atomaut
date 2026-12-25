// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the connections and the owning board are values and functions; nothing is spawned and no network is reached
/**
 * HEY-138: which connection owns a moved repository, what a filing there comes to, and which runs count as a moved repository's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import type { Connection, ConnectionsRead } from "../remote-access/connections.ts";
import type { Entry, Queue, RepoHold as RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { Unreachable } from "../remote-access/remote.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
import { fileOnOwningBoard, movedRepoNamed as movedRepositoryNamed, movedRepoOfRepository as movedRepositoryOfRepository, movedRunOf, type OwningBoardDeps as OwningBoardDependencies, owningConnection } from "./owning-board.ts";

const MOVED_TO = "hey-proxie/atomaut";
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: ["Hey-Proxie/Atomaut"] };
const FILING = { title: "t", description: "d", priority: "low", who: "w" } as const;

const readOf = (connections: readonly Connection[], refusal: string | null = null): ConnectionsRead => ({ connections, refusal, migrated: null });

/**
 * Deps over `connections`, with what reaching and sending do, and a record of whether the connections were closed.
 *
 * @param behaviour what the test changes
 * @param behaviour.connections the connections read
 * @param behaviour.reach what reaching one does
 * @param behaviour.forward what sending does
 */
function dependenciesOf({ connections = [OWNER] as readonly Connection[], reach = async () => {}, forward }: { connections?: readonly Connection[]; reach?: () => Promise<void>; forward: Forward }) {
  const closed: boolean[] = [];
  const dependencies: OwningBoardDependencies = {
    read: () => readOf(connections),
    connect: () => ({ reach: async () => { await reach(); return { key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }; }, close: () => { closed.push(true); } }),
    forward,
  };
  return { deps: dependencies, closed };
}

test("HEY-138: a repository is owned by the connection whose repos lists it, whatever the case, and by none that does not", () => {
  const read = readOf([{ name: "local", kind: "local" }, { name: "other", kind: "ssh", ssh: "agents", agentOrg: "agent-org" }, OWNER]);
  assert.equal(owningConnection(MOVED_TO, read)?.name, "atomaut");
  assert.equal(owningConnection("hey-proxie/plugin", read), undefined);
});

test("HEY-138: with no connection that owns it nothing is sent, and the refusal says what to add, and why a refused file may be the reason", async () => {
  const dependencies: OwningBoardDependencies = { read: () => readOf([{ name: "local", kind: "local" }], "connections.json is refused: it is not valid JSON"), connect: () => assert.fail("nothing is reached"), forward: () => assert.fail("nothing is sent") };
  assert.deepEqual(await fileOnOwningBoard(dependencies, MOVED_TO, FILING), { unowned: true, refused: `no connection owns ${MOVED_TO}: file it on the board that owns ${MOVED_TO}, or add "${MOVED_TO}" to the repos of that board's connection in connections.json (connections.json is refused: it is not valid JSON)` });
});

test("HEY-138: a filing the owning board takes answers its key, its address and the connection, and closes what was opened", async () => {
  const { deps, closed } = dependenciesOf({ forward: async () => ({ status: 200, body: JSON.stringify({ key: "B-9", url: "u", team: "B" }) }) });
  assert.deepEqual(await fileOnOwningBoard(deps, MOVED_TO, FILING), { filed: { key: "B-9", url: "u", board: "atomaut" } });
  assert.deepEqual(closed, [true]);
});

test("HEY-218: a 200 that says the title is covered reads as the covering ticket, not a filing", async () => {
  const { deps } = dependenciesOf({ forward: async () => ({ status: 200, body: JSON.stringify({ key: "B-3", covered: true }) }) });
  assert.deepEqual(await fileOnOwningBoard(deps, MOVED_TO, { ...FILING, unlessCovered: true }), { covered: { key: "B-3", board: "atomaut" } });
});

test("HEY-218: a 503 from a search that failed is a refusal that was answered, never an unanswered send", async () => {
  const { deps } = dependenciesOf({ forward: async () => ({ status: 503, body: JSON.stringify({ error: "the tracker could not be searched for the title, so nothing was filed: down" }) }) });
  assert.deepEqual(await fileOnOwningBoard(deps, MOVED_TO, { ...FILING, unlessCovered: true }),
    { refused: "atomaut did not file it: the tracker could not be searched for the title, so nothing was filed: down", unowned: false, failed: true });
});

testEach("a filing that does not come back as a ticket is refused with why", [
  { name: "the owning board cannot be reached", reach: async () => { throw new Unreachable("ssh: no route"); }, forward: async () => assert.fail("nothing is sent"), said: "cannot reach atomaut at https://atomaut.example: ssh: no route" },
  { name: "no answer came, so it may have been filed", reach: async () => {}, forward: async () => { throw new Error("no answer within 30 seconds"); }, said: "no answer from atomaut at https://atomaut.example (no answer within 30 seconds): check that board before filing it again" },
  { name: "the board refused", reach: async () => {}, forward: async () => ({ status: 400, body: JSON.stringify({ error: "title must be one line" }) }), said: "atomaut did not file it: title must be one line" },
  { name: "the answer is not JSON", reach: async () => {}, forward: async () => ({ status: 502, body: "<html>" }), said: "atomaut did not file it: it answered 502 with no ticket" },
], async ({ reach, forward, said }) => {
  const { deps, closed } = dependenciesOf({ reach, forward: forward as Forward });
  const sent = { ...(said.startsWith("no answer") ? { unanswered: true } : {}), ...(said.includes("502") ? { failed: true } : {}) };
  assert.deepEqual(await fileOnOwningBoard(deps, MOVED_TO, FILING), { refused: said, unowned: false, ...sent });
  assert.deepEqual(closed, [true]);
});

const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: 1, configured: "a11ign/agent-org", movedTo: MOVED_TO };
const QUEUE: Pick<Queue, "repoHolds"> = { repoHolds: { "agent-org": TRANSFER, plugin: { kind: "push", reason: "denied", since: 1 } } };
const runOf = (over: Partial<Entry> = {}): Entry => ({ ticket: { key: "X-1" }, phase: "queued", repos: ["agent-org"], ...over }) as unknown as Entry;

test("HEY-138: only a transfer hold says a repository moved", () => {
  assert.equal(movedRepositoryNamed(QUEUE, "agent-org")?.movedTo, MOVED_TO);
  assert.equal(movedRepositoryNamed(QUEUE, "plugin"), undefined);
  assert.equal(movedRepositoryNamed(QUEUE, "constructor"), undefined);
});

testEach("a run is a moved repository's held run only while it is queued and held", [
  { name: "queued", entry: runOf(), moved: "agent-org" },
  { name: "queued, behind a push hold", entry: runOf({ repos: ["plugin", "agent-org"] }), moved: "agent-org" },
  { name: "running", entry: runOf({ phase: "running" }), moved: undefined },
  { name: "a talk session, which no hold stops", entry: runOf({ talk: true }), moved: undefined },
  { name: "of another repository", entry: runOf({ repos: ["plugin"] }), moved: undefined },
], ({ entry, moved }) => {
  assert.equal(movedRunOf(entry, QUEUE)?.repo, moved);
});

testEach("HEY-217: a repository an item is about is a moved one by the hold's configured name, its new name, or a name the record of moves leads to, in any case", [
  { name: "configured", repository: "a11ign/agent-org", moved: "agent-org" },
  { name: "movedTo", repository: MOVED_TO, moved: "agent-org" },
  { name: "any case", repository: "A11ign/Agent-Org", moved: "agent-org" },
  { name: "an older name the record of moves follows", repository: "old/agent-org", moved: "agent-org" },
  { name: "another repository", repository: "a11ign/plugin", moved: undefined },
  { name: "a push hold's repository", repository: "a11ign/pushed", moved: undefined },
], ({ repository, moved }) => {
  const queue = { ...QUEUE, repoHolds: { ...QUEUE.repoHolds, pushed: { kind: "push", reason: "denied", since: 1, configured: "a11ign/pushed" } as RepositoryHold }, repoMoves: { "old/agent-org": "a11ign/agent-org", "a11ign/agent-org": MOVED_TO } };
  assert.equal(movedRepositoryOfRepository(queue, repository)?.repo, moved);
});

test("HEY-217: a queue with no holds holds no repository because it moved", () => {
  assert.equal(movedRepositoryOfRepository({}, MOVED_TO), undefined);
});

test("HEY-217: a move record that holds a mixed-case name still leads to the moved repository", () => {
  const queue = { repoHolds: { "agent-org": TRANSFER }, repoMoves: { "z/y": "A11ign/Agent-Org" } };
  assert.equal(movedRepositoryOfRepository(queue, "z/y")?.repo, "agent-org");
});
