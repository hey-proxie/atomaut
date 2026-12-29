/** HEY-582: a check parked on another host's journal is given to a verifier run when the board's store has that host's lines */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { runnerWith } from "../../after-merge/capability.ts";
import type { CheckRecord } from "../../after-merge/checks.ts";
import { journalCapabilityOf, journalRunners, verdictRunnersOf } from "../../after-merge/journal-runners.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../../after-merge/store.ts";
import { standInStore } from "../../failure-alerts/journal-store-fixture.ts";
import type { StandInStore } from "../../failure-alerts/journal-store-fixture.types.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes/writer-run.types.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { poolFixture } from "../pool-fixture.ts";

const HOUR = 60 * 60_000;
const NOW = 100 * HOUR;
const stores: StandInStore[] = [];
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

/** A board with `logs` as its store, one installed check parked on `capability`, after one sweep. */
async function swept(logs: string | undefined, capability = "agents-journal") {
  const board = poolFixture({ keys: [], max: 3, now: () => NOW, tickets: { writer: { run: "Run {request} in {dir}." }, ...(logs !== undefined && { monitoring: { logs } }) } });
  const path = afterMergeChecksPath(board.settings.stateDir);
  saveChecks(path, { checks: { "HEY-535#1": parkedOn(capability) } });
  board.store.set({ ...board.store.get(), runLog: { "HEY-535": [{ kind: "merged", url: "https://github.com/a11ign/control/pull/9", at: NOW - 2 * HOUR }] } });
  const sweep = async () => { await board.pool.refreshTracker(); await poolWorkSettled(); };
  await sweep();
  const writers = (): readonly WriterRun[] => board.store.get().writers ?? [];
  return { sweep, writers, check: () => loadChecks(path).checks["HEY-535#1"] };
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
