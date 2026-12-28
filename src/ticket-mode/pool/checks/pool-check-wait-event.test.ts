import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../../after-merge/store.ts";
import type { CheckRecord } from "../../after-merge/checks.ts";
import { herdrName } from "../pool.ts";
import { poolFixture } from "../pool-fixture.ts";
import { writerDirectory } from "../../ticket-source/ticket-paths.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { RunEvent } from "../../queue/run-log.types.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";

const HOUR = 60 * 60_000;
const START = 10 * HOUR;
const REPOSITORY = "a11ign/screenreader-worker";
const PULL = `https://github.com/${REPOSITORY}/pull/232`;
const OWN_MERGE: RunEvent = { kind: "merged", url: "https://github.com/a11ign/control/pull/9", at: START - 2 * HOUR };
const EVENT: RunEvent = { kind: "merged", url: PULL, commit: "abc", at: START + 1_000 };

const settledAll = async (): Promise<void> => poolWorkSettled();

const check: CheckRecord = { id: "HEY-33#1", key: "HEY-33", url: null, line: "The doctor shows one version.", owner: null, runner: "agent", listedAt: 1_000, state: "open" };

/** A board whose one check a verifier run has just postponed for three hours, waiting `until` the event of `screenreader-worker#232`. */
async function postponed(until: "merged" | "released") {
  const clock = { at: START };
  const codeHost = createFakeCodeHost();
  const releases = { publishes: true, held: [] as string[] };
  codeHost.releases.releases.set(REPOSITORY, releases);
  const made = poolFixture({ keys: [], max: 3, now: () => clock.at, tickets: { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } } });
  const pool = made.restart({ codeHost });
  const path = afterMergeChecksPath(made.settings.stateDir);
  saveChecks(path, { checks: { [check.id]: check } });
  made.store.set({ ...made.store.get(), runLog: { "HEY-33": [OWN_MERGE] } });
  const running = () => (made.store.get().writers ?? []).filter((run) => run.phase !== "finished");
  const sweep = async () => { await pool.refreshTracker(); await settledAll(); };
  const tick = async () => { await pool.tick(); await settledAll(); };
  await sweep();
  await tick();
  const [{ id }] = running();
  const readAgainAt = START + 3 * HOUR;
  writeFileSync(join(writerDirectory(made.settings, id), "outcome.json"), JSON.stringify({ kind: "read-again", readAgainAt: new Date(readAgainAt).toISOString(), waitsFor: { pullRequest: PULL, until }, evidence: "not there yet" }));
  made.status.set(herdrName(`writer-${id}`), "working");
  await tick();
  made.status.set(herdrName(`writer-${id}`), "idle");
  await tick();
  const merge = () => made.store.set({ ...made.store.get(), runLog: { "HEY-33": [OWN_MERGE], "HEY-34": [EVENT] } });
  return { clock, releases, merge, sweep, readAgainAt, running: () => running().map(({ mode }) => mode), checkNow: () => loadChecks(path).checks[check.id] };
}

test("HEY-469: a check is due once the merge it names is on a run log, before readAgainAt", async () => {
  const board = await postponed("merged");
  await board.sweep();
  assert.deepEqual(board.running(), []);
  board.clock.at += 60_000;
  board.merge();
  await board.sweep();
  assert.deepEqual(board.running(), ["verify"]);
  assert.ok(board.clock.at < board.readAgainAt);
});

test("HEY-469: a check whose merge never comes is due at readAgainAt and no sooner", async () => {
  const board = await postponed("merged");
  board.clock.at = board.readAgainAt - 1;
  await board.sweep();
  assert.deepEqual(board.running(), []);
  board.clock.at = board.readAgainAt;
  await board.sweep();
  assert.deepEqual(board.running(), ["verify"]);
});

test("HEY-469: a released wait is due once a release holds the merge, and not by the merge or the hour", async () => {
  const board = await postponed("released");
  board.merge();
  board.clock.at += 2 * HOUR;
  await board.sweep();
  assert.deepEqual(board.running(), []);
  board.releases.held.push("abc");
  board.clock.at += 60_000;
  await board.sweep();
  assert.deepEqual(board.running(), ["verify"]);
});
