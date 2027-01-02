/** HEY-582: a check parked on another host's journal is given to a verifier run when the board's store has that host's lines */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";

import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { CheckRecord } from "../../after-merge/checks.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../../after-merge/store.ts";
import { runnerWith } from "../../after-merge/verify/capability.ts";
import { journalCapabilityOf, journalRunners, refreshJournalHosts, verdictRunnersOf } from "../../after-merge/verify/journal-runners.ts";
import type { Work } from "../../doctor-rows/write.types.ts";
import { standInStore } from "../../failure-alerts/journal-store-fixture.ts";
import type { StandInStore } from "../../failure-alerts/journal-store-fixture.types.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes/writer-run.types.ts";
import { writerDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { poolFixture } from "../pool-fixture.ts";

const HOUR = 60 * 60_000;
const OTHER = "a11ign/screenreader-worker";
const NOW = 100 * HOUR;
const stores: Pick<StandInStore, "close">[] = [];
after(() => { for (const each of stores) each.close(); });

async function storeOf(hosts: readonly string[]) {
  const made = await standInStore(hosts.map((host) => ({ at: NOW - HOUR, host, unit: "u.service", text: "x" })));
  stores.push(made);
  return made;
}

const parkedOn = (capability: string): CheckRecord => ({
  id: "HEY-535#1", key: "HEY-535", url: null, line: "no hold in 24 h of agents' journal", owner: null, runner: "agent", evidence: "the journal", listedAt: 1000, state: "open",
  verifier: { run: null, tries: 1 }, needs: { capability, why: "this host lacks it" },
});

/** Only what the journal runners read of a board: its `settings`. */
const poolContextOf = (settings: object) => ({ settings }) as unknown as PoolContext;

const modes = (writers: readonly WriterRun[]) => writers.map(({ mode }) => mode);

/** A board with `logs` as its store, one installed check (parked on the capability `on`, or the record `on`), after one sweep. */
async function swept(logs: string | undefined, on: string | CheckRecord = "agents-journal") {
  const board = poolFixture({ keys: [], max: 3, now: () => NOW, tickets: { writer: { run: "Run {request} in {dir}." }, ...(logs !== undefined && { monitoring: { logs } }) } });
  const path = afterMergeChecksPath(board.settings.stateDir);
  saveChecks(path, { checks: { "HEY-535#1": typeof on === "string" ? parkedOn(on) : on } });
  board.store.set({ ...board.store.get(), runLog: { "HEY-535": [{ kind: "merged", url: "https://github.com/a11ign/control/pull/9", at: NOW - 2 * HOUR }] } });
  const sweep = async () => { await board.pool.refreshTracker(); await poolWorkSettled(); };
  await sweep();
  const writers = (): readonly WriterRun[] => board.store.get().writers ?? [];
  const tick = async () => { await board.pool.tick(); await poolWorkSettled(); };
  const answers = async (outcome: object) => {
    await tick();
    const { id } = writers()[0] as WriterRun;
    writeFileSync(join(writerDirectory(board.settings, id), "outcome.json"), JSON.stringify(outcome));
    board.status.set(herdrName(`writer-${id}`), "working");
    await tick();
    board.status.set(herdrName(`writer-${id}`), "idle");
    await tick();
  };
  return { sweep, answers, writers, check: () => loadChecks(path).checks["HEY-535#1"] };
}

test("a check parked on agents-journal is given to a verifier run, and no ticket is filed, when the store holds lines from agents", async () => {
  const logs = await storeOf(["agents"]);
  const board = await swept(logs.url);
  assert.deepEqual(modes(board.writers()), ["verify"]);
  assert.equal(board.check().needs?.routedTo, "this host's verifier run");
  await board.sweep();
  assert.deepEqual(modes(board.writers()), ["verify"], "and none is filed by a later sweep");
});

test("a host the store has no line from stays missing, and one ticket is filed for it", async () => {
  const logs = await storeOf(["agents"]);
  const board = await swept(logs.url, "chairman-mac-journal");
  await board.sweep();
  assert.deepEqual(modes(board.writers()), ["quick"]);
  assert.match(board.writers()[0].request, /^Runner needed: chairman-mac-journal\./);
});

test("a board with no store reads no hosts", async () => {
  await assert.doesNotReject(refreshJournalHosts(poolContextOf({ monitoring: null })));
});

test("a board with no store has no journal capability and files its one ticket", async () => {
  const board = await swept(undefined);
  await board.sweep();
  assert.deepEqual(modes(board.writers()), ["quick"]);
});

test("a store that has never been read files no ticket for a journal, and does for another capability", async () => {
  const gone = await standInStore();
  gone.close();
  const journal = await swept(gone.url);
  assert.deepEqual(modes(journal.writers()), []);
  const other = await swept(gone.url, "board-key");
  assert.deepEqual(modes(other.writers()), ["quick"]);
});

test("a host's name reads as its capability, and one no capability can hold has none", () => {
  assert.equal(journalCapabilityOf("Chairmans-MacBook.local"), "chairmans-macbook-local-journal");
  assert.equal(journalCapabilityOf("user@build_box.lan"), "user-build-box-lan-journal");
  assert.equal(journalCapabilityOf("build-runner-europe-west-product-01"), "build-runner-europe-west-product-journal");
  assert.equal(journalCapabilityOf("@"), null);
  assert.deepEqual(journalRunners([]), []);
  assert.deepEqual(journalRunners(["@", "agents"]), [{ name: "this host's verifier run", has: ["agents-journal"] }]);
});

test("a verdict given before the store was ever read counts the journal as had, and no other capability", () => {
  const context = poolContextOf({ monitoring: { logs: "http://127.0.0.1:1" } });
  const had = (capability: string) => runnerWith(capability, verdictRunnersOf(context, capability));
  assert.deepEqual([had("agents-journal"), had("board-key")], ["this host's verifier run", null]);
  const storeless = verdictRunnersOf(poolContextOf({ monitoring: null }), "agents-journal");
  assert.equal(runnerWith("agents-journal", storeless), null);
});

test("a journal check the sweep is about to route waits for its release as an agent's check, so the release is read", async () => {
  const logs = await storeOf(["agents"]);
  const codeHost = createFakeCodeHost();
  codeHost.releases.releases.set(OTHER, { publishes: true, held: [] });
  const made = poolFixture({ keys: [], max: 3, now: () => NOW, tickets: { writer: { run: "Run {request} in {dir}." }, monitoring: { logs: logs.url } } });
  const pool = made.restart({ codeHost });
  saveChecks(afterMergeChecksPath(made.settings.stateDir), { checks: { "HEY-535#1": parkedOn("agents-journal") } });
  made.store.set({ ...made.store.get(), runLog: { "HEY-535": [{ kind: "merged", url: `https://github.com/${OTHER}/pull/2`, commit: "abc", at: NOW - 2 * HOUR }] } });
  await pool.refreshTracker();
  await poolWorkSettled();
  assert.deepEqual(codeHost.calls.filter((call) => call.startsWith("readReleasesHolding")), [`readReleasesHolding ${OTHER} abc`]);
});

test("a verifier run's cannot-run-here before the store was ever read leaves a journal check routed, though its ticket was declined", async () => {
  const gone = await standInStore();
  gone.close();
  const unparked: CheckRecord = { ...parkedOn("agents-journal"), needs: undefined, verifier: undefined, declinedNeed: { capability: "agents-journal", reason: "nothing to file" } };
  const board = await swept(gone.url, unparked);
  await board.answers({ kind: "cannot-run-here", needs: "agents-journal", evidence: "the search could not answer" });
  assert.deepEqual([board.check().state, board.check().needs?.routedTo], ["open", "this host's verifier run"]);
});

test("HEY-602: a journal check on its last try whose run cannot answer is closed with its follow-up at the next sweep", async () => {
  const logs = await storeOf(["agents"]);
  const board = await swept(logs.url);
  await board.answers({ kind: "cannot-run-here", needs: "agents-journal", evidence: "the window has a gap" });
  await board.sweep();
  assert.deepEqual([board.check().state, board.check().noResult], ["failed", true]);
  const followUps = board.writers().filter(({ mode }) => mode === "quick");
  assert.deepEqual(followUps.map(({ request }) => request.split("\n", 1)[0]), ["Follow-up to HEY-535: its after-merge check got no result."]);
});

test("HEY-653: a host whose doctor rows the store holds has a doctor, cut to fit like its journal, and one without has none", async () => {
  const made = await standInStore([
    { at: NOW - HOUR, host: "agents", unit: "atomaut-instance.service", text: "ticket:serve: doctor row: node: ok: v24 level=info" },
    { at: NOW - HOUR, host: "chairman-mac", unit: "u.service", text: "x" },
  ]);
  stores.push(made);
  const has = await swept(made.url, "agents-doctor");
  assert.deepEqual(modes(has.writers()), ["verify"]);
  const lacks = await swept(made.url, "chairman-mac-doctor");
  await lacks.sweep();
  assert.deepEqual(modes(lacks.writers()), ["quick"]);
  assert.match(lacks.writers()[0].request, /^Runner needed: chairman-mac-doctor\./);
  assert.deepEqual(journalRunners([], ["build-runner-europe-west-product-01"]), [{ name: "this host's verifier run", has: ["build-runner-europe-west-product-doctor"] }]);
});

test("HEY-653: a store that has never been read files no ticket for a doctor", async () => {
  const gone = await standInStore();
  gone.close();
  const board = await swept(gone.url, "agents-doctor");
  assert.deepEqual(modes(board.writers()), []);
});

/** A store that lists its hosts, `agents` alone, and answers every search for doctor rows with a 500. */
async function storeWithoutDoctorRows(): Promise<string> {
  const server = createServer((request, response) => void answerHostsOnly(request, response));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  stores.push({ close: () => server.close() });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

async function answerHostsOnly(request: IncomingMessage, response: ServerResponse): Promise<void> {
  let body = "";
  for await (const chunk of request) body += chunk;
  const isRows = new URLSearchParams(body).get("query")?.startsWith("unit:=") === true;
  response.writeHead(isRows ? 500 : 200).end(isRows ? "too slow" : `${JSON.stringify({ host: "agents" })}\n`);
}

test("HEY-653: a doctor list that cannot be read stops no journal, and files no ticket for a doctor", async () => {
  const logs = await storeWithoutDoctorRows();
  const journal = await swept(logs);
  const doctor = await swept(logs, "agents-doctor");
  assert.deepEqual([modes(journal.writers()), modes(doctor.writers())], [["verify"], []]);
});

test("HEY-653: a store read whole says nothing", async () => {
  const logs = await storeOf(["agents"]);
  const said: string[] = [];
  await capture(said, () => refreshJournalHosts({ settings: { monitoring: { logs: logs.url } }, now: () => NOW } as unknown as PoolContext));
  assert.deepEqual(said, []);
});

async function capture(said: string[], work: Work): Promise<void> {
  const real = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string) => { said.push(chunk); return true; }) as typeof real;
    await work();
  } finally {
    process.stderr.write = real;
  }
}

const FIGURES_LINE = "ticket:serve: scope figures: host release=v0.534.0 runs=8 cpu_some_us=5 cpu_some_avg300=1.00 level=info";

test("HEY-717: a check parked on agents-cgroup-files, as HEY-676#1 is, goes to a verifier run when the store holds a recent figures line, and no ticket is filed", async () => {
  const made = await standInStore([{ at: NOW - 47 * HOUR, host: "agents", unit: "atomaut-instance.service", text: FIGURES_LINE }]);
  stores.push(made);
  const board = await swept(made.url, "agents-cgroup-files");
  assert.deepEqual(modes(board.writers()), ["verify"]);
  assert.equal(board.check().needs?.routedTo, "this host's verifier run");
  await board.sweep();
  assert.deepEqual(modes(board.writers()), ["verify"]);
});

test("HEY-717: a host with no figures line in 48 hours stays without its cgroup files, and one ticket is filed", async () => {
  const made = await standInStore([
    { at: NOW - 48 * HOUR - 1, host: "chairman-mac", unit: "atomaut-instance.service", text: FIGURES_LINE },
    { at: NOW - HOUR, host: "chairman-mac", unit: "u.service", text: FIGURES_LINE },
    { at: NOW - HOUR, host: "chairman-mac", unit: "atomaut-instance.service", text: "ticket:serve: HEY-1: the run said scope figures: host " },
  ]);
  stores.push(made);
  const board = await swept(made.url, "chairman-mac-cgroup-files");
  await board.sweep();
  assert.deepEqual(modes(board.writers()), ["quick"]);
  assert.match(board.writers()[0].request, /^Runner needed: chairman-mac-cgroup-files\./);
});

test("HEY-717: a store that has never been read files no ticket for cgroup files", async () => {
  const gone = await standInStore();
  gone.close();
  const board = await swept(gone.url, "agents-cgroup-files");
  assert.deepEqual(modes(board.writers()), []);
});

/** A store that lists its hosts, `agents` alone, and answers a search for a board's line with a 500 when it holds `broken`, else with no host. */
async function storeWithout(broken: string): Promise<string> {
  const server = createServer((request, response) => void answerBut(broken, request, response));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  stores.push({ close: () => server.close() });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

async function answerBut(broken: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  let body = "";
  for await (const chunk of request) body += chunk;
  const query = new URLSearchParams(body).get("query") ?? "";
  if (query.includes(broken)) response.writeHead(500).end("too slow");
  else response.writeHead(200).end(query.startsWith("unit:=") ? "" : `${JSON.stringify({ host: "agents" })}\n`);
}

test("HEY-717: a figures list that cannot be read files no ticket for cgroup files, and stops no doctor or journal", async () => {
  const logs = await storeWithout("figures");
  const figures = await swept(logs, "agents-cgroup-files");
  const doctor = await swept(logs, "agents-doctor");
  const journal = await swept(logs);
  assert.deepEqual([modes(figures.writers()), modes(doctor.writers()), modes(journal.writers())], [[], ["quick"], ["verify"]]);
});
