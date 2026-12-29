/**
 * HEY-287: the `gh-listen` source: which pull requests are listened to, the hints it reports, restarts, giving a repository up after three failures, and the source and reason each repository is shown with.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullListener } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import { MAX_LISTENERS } from "./event-source.ts";
import type { EventSourceSetting, ReceiverState } from "./event-source.types.ts";
import { hintedBoard, settled } from "./fixture.ts";
import type { ChangeHint } from "./hint.types.ts";
import { GIVE_UP_MS, listenSource, STAYED_MS } from "./listen-source.ts";
import type { WantsRepository } from "./listen-source.types.ts";
import { sourceBook } from "./source-book.ts";
import { startChangeHints } from "./start.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");

/** A function that ignores what it is given and returns nothing. */
const noop = (): undefined => undefined;

/** A clock that reads the fixture's instant. */
const clockAtNow = (): number => NOW;

/** The address of the atomaut repository on GitHub. */
const readAtomaut = (): string => "https://github.com/hey-proxie/atomaut";

/** Origins that name the atomaut repository on GitHub. */
const atomautOrigins = async () => readAtomaut;

/** Origins that name no repository. */
const noOrigins = async () => noop;

/** Origins that name `repository` on GitHub. */
const originsOf = (repository: string) => {
  const read = (): string => `https://github.com/${repository}`;
  return async () => read;
};
const pull = (number: number, repository = "hey-proxie/atomaut"): string => `https://github.com/${repository}/pull/${number}`;

/** Looks, attaches the listener `run` has on `url`, and ends it after `ms`. */
function attachAndEnd(run: ReturnType<typeof sourced>, url: string, ms: number): void {
  run.look();
  present(run.listeners.get(url), "the change listener on the run's url").attached();
  run.wait(ms);
  run.fail(url);
}

/** A source over a fake listener of the pull requests `urls`, of the repositories `wants` names: who is listened to, what was reported, and the clock. */
function sourced(urls: string[], wants: WantsRepository = () => true) {
  const listeners = new Map<string, PullListener>();
  const started: string[] = [];
  const stopped: string[] = [];
  const reported: ChangeHint[] = [];
  const logged: string[] = [];
  const clock = { now: NOW };
  const open = [...urls];
  const source = listenSource({
    listen: (url, listener) => {
      started.push(url);
      listeners.set(url, listener);
      return () => {
        stopped.push(url);
        listeners.delete(url);
      };
    },
    pulls: () => open, wants, now: () => clock.now, log: (line) => void logged.push(line),
  });
  const look = () => source.look((hints) => void reported.push(...hints));
  const fail = (url: string, reason = "HTTP 403") => {
    look();
    const listener = present(listeners.get(url), "the change listener of the failing url");
    listeners.delete(url);
    listener.failed(reason);
  };
  const wait = (ms: number): void => { clock.now += ms; };
  return { source, look, fail, wait, listeners, started, stopped, reported, logged, clock, open };
}

test("HEY-287: an attach reads the pull request's state once, and an event hints at it", () => {
  const run = sourced([pull(1)]);
  run.look();
  run.look();
  assert.deepEqual(run.started, [pull(1)], "a pull request under a listener gets no second one");
  assert.deepEqual(run.reported, [], "nothing is read before the listener attaches");
  present(run.listeners.get(pull(1)), "the change listener of pull request one").attached();
  present(run.listeners.get(pull(1)), "the change listener of pull request one").changed("pull");
  present(run.listeners.get(pull(1)), "the change listener of pull request one").changed("state");
  assert.deepEqual(run.reported, ["state", "pull", "state"].map((kind) => ({ kind, repo: "hey-proxie/atomaut", number: 1, sha: null })));
});

test("HEY-287: at most 10 are listened to, newest first, and one that ends or is unwanted is stopped", () => {
  const urls = Array.from({ length: MAX_LISTENERS + 2 }, (_, at) => pull(at + 1));
  const run = sourced(urls);
  run.look();
  assert.deepEqual(run.started, urls.slice(0, 10));
  run.open.shift();
  run.look();
  assert.deepEqual(run.stopped, [pull(1)]);
  assert.equal(run.started.at(-1), pull(11));
  run.source.stop();
  assert.equal(run.listeners.size, 0, "stopping the source stops every listener");
});

test("HEY-287: a repository that is not wanted is not listened to", () => {
  const run = sourced([pull(1), pull(2, "hey-proxie/plugin")], (repository) => repository === "hey-proxie/plugin");
  run.look();
  assert.deepEqual(run.started, [pull(2, "hey-proxie/plugin")]);
});

test("HEY-287: a listener that exits is started again, and three failures in a row leave its repository to the timers for 10 minutes", () => {
  const run = sourced([pull(1), pull(2, "hey-proxie/plugin")]);
  run.fail(pull(1));
  run.fail(pull(1));
  assert.deepEqual(run.source.listening().get("hey-proxie/atomaut"), { open: 1, attached: 0, failure: null });
  run.fail(pull(1), "not enabled for this account");
  assert.equal(run.started.filter((url) => url === pull(1)).length, 3, "each exit was followed by a new start");
  assert.deepEqual(run.source.listening().get("hey-proxie/atomaut"), { open: 1, attached: 0, failure: "not enabled for this account" });
  assert.match(run.logged.join(','), /failed 3 times in a row, so hey-proxie\/atomaut is polled.*not enabled for this account/);
  run.clock.now += GIVE_UP_MS - 1;
  run.look();
  assert.equal(run.started.filter((url) => url === pull(1)).length, 3, "nothing is started while it is given up");
  assert.equal(run.listeners.has(pull(2, "hey-proxie/plugin")), true, "another repository is not given up with it");
  run.clock.now += 1;
  run.look();
  assert.equal(run.started.filter((url) => url === pull(1)).length, 4);
});

test("HEY-287: a listener that attaches and ends at once is not restarted for ever", () => {
  const run = sourced([pull(1)]);
  for (let turn = 0; turn < 3; turn += 1) attachAndEnd(run, pull(1), 1000);
  run.look();
  assert.equal(run.started.length, 3);
});

test("HEY-287: a listener that stayed attached ends the count of failures in a row", () => {
  const run = sourced([pull(1)]);
  run.fail(pull(1));
  run.fail(pull(1));
  attachAndEnd(run, pull(1), STAYED_MS);
  run.fail(pull(1));
  run.look();
  assert.equal(run.listeners.has(pull(1)), true);
});

test("HEY-287: a pull request that cannot be listened to stops no attached listener of its repository", () => {
  const run = sourced([pull(1), pull(2)]);
  run.look();
  present(run.listeners.get(pull(1)), "the change listener of pull request one").attached();
  for (let turn = 0; turn < 3; turn += 1) run.fail(pull(2));
  run.look();
  assert.deepEqual(run.listeners.keys().toArray(), [pull(1)]);
  assert.deepEqual(run.source.listening().get("hey-proxie/atomaut"), { open: 2, attached: 1, failure: "HTTP 403" });
});

test("HEY-287: one failure each of three pull requests is not three in a row", () => {
  const run = sourced([pull(1), pull(2), pull(3)]);
  for (const url of [pull(1), pull(2), pull(3)]) run.fail(url);
  run.look();
  assert.equal(run.listeners.size, 3);
});

/** A book over one clone with `setting`, told of listening and then that the receiver is `receiver`. */
async function booked(setting: EventSourceSetting, receiver: ReceiverState = "none") {
  const book = sourceBook({ clones: { atomaut: "/repos/atomaut" }, settings: { atomaut: setting }, stateDir: temporaryDirectory("change-hints-listen-"), origins: atomautOrigins, log: noop, now: clockAtNow });
  await book.refresh();
  const listening = { open: 2, attached: 0, failure: null as string | null };
  book.listeningFrom(() => new Map([["hey-proxie/atomaut", { ...listening }]]));
  const row = () => {
    const { source, reason, failing } = present(book.rows(), "the first row of the listening book")[0];
    return { source, reason, ...(failing && { failing }) };
  };
  assert.equal(book.listens("hey-proxie/atomaut"), false, "nothing is listened to before the receiver is looked for");
  book.receiverIs(receiver);
  return { book, listening, row };
}

test("HEY-287: auto with no webhook is gh listen once a listener attaches, and polling with gh's reason when it cannot", async () => {
  const { book, listening, row } = await booked("auto");
  assert.equal(book.listens("Hey-Proxie/atomaut"), true);
  assert.deepEqual(row(), { source: "poll", reason: "this machine has no event receiver" });
  listening.attached = 1;
  assert.deepEqual(row(), { source: "gh-listen", reason: "listening to 1 of 2 open pull requests" });
  listening.attached = 0;
  listening.failure = "HTTP 403";
  assert.deepEqual(row(), { source: "poll", reason: "this machine has no event receiver; gh event listen failed: HTTP 403" });
});

test("HEY-287: auto prefers a webhook that delivers, and listens again when the receiver goes down", async () => {
  const { book, row } = await booked("auto", "up");
  await book.noteDeliveries([{ repo: "hey-proxie/atomaut", receivedAt: new Date(NOW).toISOString() }]);
  assert.equal(book.listens("hey-proxie/atomaut"), false);
  assert.equal(row().source, "webhook");
  book.receiverIs("down");
  assert.equal(book.listens("hey-proxie/atomaut"), true);
});

test("HEY-287: forced gh-listen listens beside a working webhook, passes its deliveries over, and says when it fails", async () => {
  const { book, listening, row } = await booked("gh-listen", "up");
  assert.equal(book.listens("hey-proxie/atomaut"), true);
  assert.equal(book.passesOver("hey-proxie/atomaut"), true);
  assert.deepEqual(row(), { source: "poll", reason: "set to gh-listen in tickets.eventSources; not listening yet (at most 10 pull requests are listened to at once)" });
  listening.attached = 2;
  assert.deepEqual(row(), { source: "gh-listen", reason: "set to gh-listen in tickets.eventSources; listening to 2 of 2 open pull requests" });
  listening.attached = 0;
  listening.failure = "HTTP 403";
  assert.deepEqual(row(), { source: "poll", reason: "set to gh-listen in tickets.eventSources, but gh event listen failed: HTTP 403; polled meanwhile", failing: true });
  listening.failure = null;
  listening.open = 0;
  assert.deepEqual(row(), { source: "poll", reason: "set to gh-listen in tickets.eventSources; no open pull request to listen to" });
});

for (const setting of ["webhook", "poll"] as const) {
  test(`HEY-287: a repository set to ${setting} is not listened to`, async () => {
    const { book } = await booked(setting, "down");
    assert.equal(book.listens("hey-proxie/atomaut"), false);
  });
}

test("HEY-287: forced gh-listen on a code host that cannot listen says so", async () => {
  const book = sourceBook({ clones: { atomaut: "/repos/atomaut" }, settings: { atomaut: "gh-listen" }, stateDir: temporaryDirectory("change-hints-listen-"), origins: noOrigins, log: noop });
  await book.refresh();
  book.receiverIs("none");
  assert.deepEqual(book.rows(), [{ repository: "atomaut", source: "poll", reason: "set to gh-listen in tickets.eventSources, but the code host cannot listen; polled meanwhile", failing: true }]);
});

test("HEY-287: on a board, an attach reads a merge the listener missed, and records it", async () => {
  const board = await hintedBoard();
  const reads = board.pool.hintedReads();
  const stop = await startChangeHints({ env: { ATOMAUT_HOST: `${temporaryDirectory("change-hints-nohost-")}/host.json` }, stateDir: temporaryDirectory("change-hints-state-"), log: () => undefined, reads });
  await settled();
  const listener = present(board.host.listeners.get(board.url), "the change listener of the board's url");
  assert.ok(listener, "the run's open pull request is listened to");
  present(board.host.pullAt(board.url), "the pull request at the board's url").state = "merged";
  listener.attached();
  await settled();
  assert.equal(board.entry().pullStates?.[board.url], "merged");
  stop();
  assert.equal(board.host.listeners.size, 0);
});

test("HEY-287: on a board with no receiver, each repository's source says polling until a listener attaches, then gh listen", async () => {
  const board = await hintedBoard();
  const repository = new URL(board.url).pathname.split("/").slice(1, 3).join("/");
  const name = repository.split("/", 2)[1];
  const book = sourceBook({ clones: { [name]: `/repos/${name}` }, settings: {}, stateDir: temporaryDirectory("change-hints-book-"), origins: originsOf(repository), log: noop });
  const host = `${temporaryDirectory("change-hints-host-")}/host.json`;
  writeFileSync(host, "{}");
  const stop = await startChangeHints({ env: { ATOMAUT_HOST: host }, stateDir: temporaryDirectory("change-hints-state-"), log: () => undefined, reads: board.pool.hintedReads(), book });
  await settled();
  assert.deepEqual(book.rows(), [{ repository: name, source: "poll", reason: "this machine has no event receiver" }]);
  present(board.host.listeners.get(board.url), "the change listener of the board's url").attached();
  assert.deepEqual(book.rows(), [{ repository: name, source: "gh-listen", reason: "listening to 1 of 1 open pull request" }]);
  await settled();
  stop();
});

const NOT_ENABLED = "gh: event subscriptions are in preview and not enabled for this account: HTTP 403: Forbidden";

/** Refuses the listener of `run` on the first pull request, and lets the day pass in which nothing is asked. */
function refusedForADay(run: ReturnType<typeof sourced>): void {
  run.fail(pull(1), NOT_ENABLED);
  run.wait(24 * 60 * 60_000 - 1);
  run.look();
  assert.equal(run.listeners.size, 0, "not asked again before the day is over");
  run.wait(1);
}

test("HEY-364: a refusal of the whole account is said once, at info, and the repository is asked again once a day", () => {
  const run = sourced([pull(1), pull(2)]);
  for (let tries = 0; tries < 3; tries += 1) refusedForADay(run);
  assert.deepEqual(run.logged, ["change hints: GitHub event subscriptions are not enabled for this account (HTTP 403), so hey-proxie/atomaut is polled, and asked again once a day level=info"]);
  assert.deepEqual(run.started.filter((url) => url === pull(1)).length, 3, "one try a day");
  run.look();
  present(run.listeners.get(pull(1)), "the change listener of pull request one").attached();
  run.wait(STAYED_MS);
  run.fail(pull(2), NOT_ENABLED);
  assert.equal(run.logged.length, 1, "while another listener is attached the refusal is that pull request's, by today's path");
  run.fail(pull(1), "HTTP 500");
  run.fail(pull(1), NOT_ENABLED);
  assert.equal(run.logged.length, 2, "after a listener attached, a new refusal is said again");
});
