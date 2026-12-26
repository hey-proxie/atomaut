// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the origins and the clock are injected; the queue, the cursor and the kept deliveries are files in a temporary folder
/**
 * HEY-287: each repository has its own source of change hints, chosen automatically or forced by `tickets.eventSources`, and the board says which and why.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { DELIVERY_FRESH_MS, eventSourceRow, eventSourcesLine } from "./event-source.ts";
import type { BookedOptions, EventSourceRow, SourceFacts, SourceRowCase } from "./event-source.types.ts";
import { line } from "./fixture.ts";
import { sourceBook } from "./source-book.ts";
import { changeHintSourceOf } from "./start.ts";
import { webhookSource } from "./webhook-source.ts";
import type { ChangeHint } from "./hint.types.ts";
import type { DeclaredRepositories, EventSourceRefusalCase } from "./event-source.types.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const FACTS: SourceFacts = { repository: "atomaut", setting: "auto", receiver: "up", deliveredAt: NOW - 1000, now: NOW };
const SET_WEBHOOK = "set to webhook in tickets.eventSources";

/** A row of a repository named `repository`, with `source` and `reason`, and `isFailing` when it is a forced source that does not work. */
const row = (repository: string, source: "webhook" | "poll", isFailing?: true): EventSourceRow => ({ repository, source, reason: "", ...(isFailing ? { failing: isFailing } : {}) });

/** Reads `tickets.eventSources` of a settings file that has `tickets` as given. */
const readEventSources = (tickets: object) => parseTicketSettings({ clones: { atomaut: "/repos/atomaut" }, tickets }).eventSources;

/** The `github` key of the declared repositories, which the board reads from its host file. */
const declaredKeys = (): DeclaredRepositories => [{ key: "github", repo: "hey-proxie/.github" }];

/** The GitHub origin of each clone path, as git reports it. */
const ORIGINS: Record<string, string> = { "/repos/atomaut": "git@github.com:Hey-Proxie/atomaut.git", "/repos/plugin": "https://github.com/hey-proxie/plugin", "/repos/alias": "git@github-work:hey-proxie/toolchain.git", "/repos/again": "https://github.com/hey-proxie/plugin.git", "/repos/dot": "git@github-work:hey-proxie/.github.git" };

/** The origin of the clone at `path`, read from `ORIGINS`. */
const readOrigin = (path: string): string => ORIGINS[path];

/** Origins that `ORIGINS` names, for each clone. */
const originsFromTable = async () => readOrigin;

/** A stop that does nothing, for a timer the test never runs. */
const stopNothing = (): void => undefined;

/** The origin of a path that the test does not name: none. */
const noOrigin = (): undefined => undefined;

testEach<SourceRowCase>("HEY-287: a repository's source", [
  { name: "auto with a recent delivery", facts: {}, expected: { source: "webhook", reason: "a delivery from this repository in the last 7 days" } },
  { name: "auto with a delivery 7 days old", facts: { deliveredAt: NOW - DELIVERY_FRESH_MS }, expected: { source: "webhook", reason: "a delivery from this repository in the last 7 days" } },
  { name: "auto with an older delivery", facts: { deliveredAt: NOW - DELIVERY_FRESH_MS - 1 }, expected: { source: "poll", reason: "no delivery from this repository in 7 days" } },
  { name: "auto with no delivery", facts: { deliveredAt: undefined }, expected: { source: "poll", reason: "no delivery from this repository in 7 days" } },
  { name: "auto with the receiver down", facts: { receiver: "down" }, expected: { source: "poll", reason: "the event receiver is down" } },
  { name: "auto with no receiver", facts: { receiver: "none" }, expected: { source: "poll", reason: "this machine has no event receiver" } },
  { name: "auto with events that cannot be read", facts: { receiver: "unreadable" }, expected: { source: "poll", reason: "this machine's events setting could not be read" } },
  { name: "forced poll", facts: { setting: "poll" }, expected: { source: "poll", reason: "set to poll in tickets.eventSources" } },
  { name: "forced webhook with no delivery", facts: { setting: "webhook", deliveredAt: undefined }, expected: { source: "webhook", reason: SET_WEBHOOK } },
  { name: "forced webhook with the receiver down", facts: { setting: "webhook", receiver: "down" }, expected: { source: "poll", reason: `${SET_WEBHOOK}, but the event receiver is down; polled meanwhile`, failing: true } },
  { name: "forced webhook with no receiver", facts: { setting: "webhook", receiver: "none" }, expected: { source: "poll", reason: `${SET_WEBHOOK}, but this machine has no event receiver; polled meanwhile`, failing: true } },
], ({ facts, expected }) => {
  assert.deepEqual(eventSourceRow({ ...FACTS, ...facts }), { repository: "atomaut", ...expected });
});

test("HEY-287: board_status's line counts the sources and names each forced one that is not working", () => {
  assert.equal(eventSourcesLine([row("a", "webhook"), row("b", "poll")]), "GitHub changes: 1 by webhook, 1 by polling");
  assert.equal(eventSourcesLine([row("a", "poll", true), row("b", "poll")]), "GitHub changes: 0 by webhook, 2 by polling; forced source not working, polled meanwhile: a");
});

test("HEY-287: tickets.eventSources is read by name, and is empty when absent", () => {
  assert.deepEqual(readEventSources({}), {});
  assert.deepEqual(readEventSources({ eventSources: { atomaut: "poll" } }), { atomaut: "poll" });
});

testEach<EventSourceRefusalCase>("HEY-287: tickets.eventSources refuses", [
  { name: "a name clones does not have", eventSources: { other: "poll" }, message: /tickets\.eventSources\.other.*names no repository of clones/ },
  { name: "an unknown word", eventSources: { atomaut: "smoke" }, message: /tickets\.eventSources\.atomaut.*not "smoke"/ },
  { name: "a list", eventSources: ["poll"], message: /tickets\.eventSources.*must be a map/ },
], ({ eventSources, message }) => {
  assert.throws(() => parseTicketSettings({ clones: { atomaut: "/repos/atomaut" }, tickets: { eventSources } }), message);
});

/** A book over two clones whose origins are GitHub repositories, with the `settings` given and `more` clones beside them, and a webhook source over a queue file that tells it what it hears. */
function booked({ settings = {}, more = {} }: BookedOptions = {}) {
  const folder = temporaryDirectory("change-hints-book-");
  const paths = { queuePath: join(folder, "queue.jsonl"), cursorPath: join(folder, "cursor") };
  const clock = { now: NOW };
  function made() { return sourceBook({ clones: { atomaut: "/repos/atomaut", plugin: "/repos/plugin", ...more }, settings, stateDir: folder, origins: originsFromTable, log: () => undefined, now: () => clock.now, declared: declaredKeys }); }
  const book = made();
  const beat = (at: number): void => writeFileSync(`${paths.queuePath}.alive`, `${new Date(at).toISOString()}\n`);
  beat(NOW);
  writeFileSync(paths.queuePath, "");
  const source = webhookSource({ ...paths, now: () => clock.now, log: () => undefined, schedule: () => stopNothing, book });
  const taken: ChangeHint[] = [];
  const look = () => source.look((hints) => void taken.push(...hints));
  const deliver = async (...repos: string[]) => {
    appendFileSync(paths.queuePath, repos.map((repository, index) => `${JSON.stringify(line({ deliveryId: `${repository}-${clock.now}-${index}`, repo: repository, receivedAt: new Date(clock.now).toISOString() }))}\n`).join(""));
    await look();
  };
  const sources = () => book.rows()?.map(({ repository, source: kind }) => `${repository}:${kind}`);
  return { book, made, folder, clock, beat, look, deliver, sources, taken };
}

test("HEY-287: a repository is a webhook's once it delivers, another stays polled, and a restart remembers it", async () => {
  const board = booked();
  assert.equal(board.book.rows(), null, "nothing is claimed before the receiver is looked for");
  await board.look();
  assert.deepEqual(board.sources(), ["atomaut:poll", "plugin:poll"]);
  await board.deliver("hey-proxie/atomaut");
  assert.deepEqual(board.sources(), ["atomaut:webhook", "plugin:poll"]);
  const restarted = board.made();
  await restarted.refresh();
  restarted.receiverIs("up");
  assert.deepEqual(restarted.rows()?.map(({ source }) => source), ["webhook", "poll"]);
});

test("HEY-287: an old heartbeat turns the repository back to polling", async () => {
  const board = booked();
  await board.look();
  await board.deliver("hey-proxie/atomaut");
  board.clock.now += 10 * 60_000;
  await board.look();
  assert.deepEqual(board.sources(), ["atomaut:poll", "plugin:poll"]);
});

test("HEY-287: a repository set to poll has its deliveries passed over, and no other", async () => {
  const board = booked({ settings: { atomaut: "poll" } });
  await board.look();
  await board.deliver("hey-proxie/atomaut", "hey-proxie/plugin");
  assert.deepEqual(board.taken.map(({ repo: repository }) => repository), ["hey-proxie/plugin"]);
  assert.deepEqual(board.sources(), ["atomaut:poll", "plugin:webhook"]);
});

test("HEY-287: a clone whose origin is not a github.com address is taken for the repository of its name", async () => {
  const board = booked({ more: { toolchain: "/repos/alias" } });
  await board.look();
  await board.deliver("hey-proxie/toolchain");
  assert.deepEqual(board.sources(), ["atomaut:poll", "plugin:poll", "toolchain:webhook"]);
  const polled = booked({ settings: { toolchain: "poll" }, more: { toolchain: "/repos/alias" } });
  await polled.look();
  await polled.deliver("hey-proxie/toolchain");
  assert.deepEqual(polled.taken, []);
});

test("HEY-287: a clone under a declared key is the declared repository, whatever its origin says", async () => {
  const board = booked({ settings: { github: "poll" }, more: { github: "/repos/dot" } });
  await board.look();
  await board.deliver("hey-proxie/.github");
  assert.deepEqual(board.taken, []);
});

test("HEY-287: two names of one repository are both polled when either is set to poll", async () => {
  const board = booked({ settings: { again: "poll" }, more: { again: "/repos/again" } });
  await board.look();
  await board.deliver("hey-proxie/plugin");
  assert.deepEqual(board.taken, []);
  assert.deepEqual(board.sources(), ["atomaut:poll", "plugin:poll", "again:poll"]);
});

test("HEY-287: a stored line that names no repository holds back no later delivery", async () => {
  const board = booked();
  await board.look();
  appendFileSync(join(board.folder, "queue.jsonl"), `${JSON.stringify({ deliveryId: "bare", event: "pull_request", receivedAt: new Date(NOW).toISOString() })}\n`);
  await board.deliver("hey-proxie/atomaut");
  assert.deepEqual(board.taken.map(({ repo: repository }) => repository), ["hey-proxie/atomaut"]);
});

test("HEY-287: kept deliveries that cannot be written hold back no hint", async () => {
  const board = booked();
  await board.look();
  mkdirSync(join(board.folder, "tickets", "github-events.delivered.json.tmp"), { recursive: true });
  await board.deliver("hey-proxie/atomaut");
  assert.equal(board.taken.length, 1);
});

test("HEY-287: a host with no receiver shows every repository as polled, and says why", async () => {
  const folder = temporaryDirectory("change-hints-none-");
  const hostPath = join(folder, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { atomaut: "/repos/atomaut" } }));
  const book = sourceBook({ clones: { atomaut: "/repos/atomaut" }, settings: {}, stateDir: folder, origins: async () => noOrigin, log: () => undefined });
  const source = await changeHintSourceOf({ env: { ATOMAUT_HOST: hostPath }, stateDir: folder, log: () => undefined, book });
  assert.equal(source.name, "poll");
  assert.deepEqual(book.rows(), [{ repository: "atomaut", source: "poll", reason: "this machine has no event receiver" }]);
});
