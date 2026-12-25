import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../after-merge/store.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { herdrName } from "./pool.ts";
import { poolFixture } from "./pool-fixture.ts";
import { writerDirectory } from "../ticket-source/ticket-paths.ts";
import type { RunEvent } from "../queue/run-log.types.ts";

const HOUR = 60 * 60_000;
const LINE = "On the agents host after the release, the doctor shows one version.";
const EVIDENCE = "run the doctor on the host and quote the version line";

const settledAll = async (): Promise<void> => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

const check = (id: string, over: Partial<CheckRecord> = {}): CheckRecord => ({
  id, key: id.split("#")[0], url: `https://linear.app/a11ign/issue/${id.split("#")[0]}`, line: LINE, owner: null, runner: "agent", evidence: EVIDENCE, listedAt: 1_000, state: "open", ...over,
});

async function readsAgain(board: ReturnType<typeof world>, read: number): Promise<void> {
  await board.answers(await startVerifier(board), { kind: "read-again", readAgainAt: new Date(board.clock.at + DAY).toISOString(), evidence: `still 3 of 7 days (read ${read})` });
  if (read < 4) assert.equal(board.checks()["HEY-33#1"].state, "open");
}

async function startVerifier(board: ReturnType<typeof world>): Promise<string> {
  await board.sweep();
  await board.tick();
  return board.writers()[0].id;
}

function world(checks: readonly CheckRecord[], { writer = true, merged = {} }: { writer?: boolean; merged?: Record<string, readonly RunEvent[]> } = {}) {
  const clock = { at: 10 * HOUR };
  const made = poolFixture({ keys: [], max: 3, now: () => clock.at, tickets: writer ? { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } } : {} });
  const path = afterMergeChecksPath(made.settings.stateDir);
  saveChecks(path, { checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
  made.store.set({ ...made.store.get(), runLog: merged });
  const writers = () => made.store.get().writers ?? [];
  const run = (id: string) => writers().find((one) => one.id === id)!;
  const sweep = async () => { await made.pool.refreshTracker(); await settledAll(); };
  const tick = async () => { await made.pool.tick(); await settledAll(); };
  const dirOf = (id: string) => writerDirectory(made.settings, id);
  const answers = async (id: string, outcome: Record<string, unknown>) => {
    writeFileSync(join(dirOf(id), "outcome.json"), JSON.stringify(outcome));
    made.status.set(herdrName(`writer-${id}`), "working");
    await tick();
    made.status.set(herdrName(`writer-${id}`), "idle");
    await tick();
  };
  return { ...made, clock, path, writers, run, sweep, tick, dirOf, answers, checks: () => loadChecks(path).checks };
}

const MERGED_AT = 10 * HOUR - 2 * HOUR;
const merged: Record<string, readonly RunEvent[]> = { "HEY-33": [{ kind: "merged", url: "https://github.com/a11ign/control/pull/9", at: MERGED_AT }] };
const DAY = 24 * HOUR;

test("HEY-220: a verifier run that ends read-again keeps its check open, files no follow-up and no capability ticket, and runs again at the first sweep after dueAt", async () => {
  const board = world([check("HEY-33#1")], { merged });
  const first = await startVerifier(board);
  const readAt = new Date(board.clock.at + 3 * DAY).toISOString();
  await board.answers(first, { kind: "read-again", readAgainAt: readAt, evidence: "the log covers 3 of the 7 days the line asks for" });
  const waiting = board.checks()["HEY-33#1"];
  assert.deepEqual([waiting.state, waiting.dueAt, waiting.readAgain?.times, waiting.needs, waiting.verifier], ["open", Date.parse(readAt), 1, undefined, { run: null, tries: 0 }]);
  await board.sweep();
  assert.deepEqual(board.writers().filter((one) => one.phase !== "finished"), [], "no follow-up, no capability ticket and no new run while it waits");
  board.clock.at = Date.parse(readAt) - 1;
  await board.sweep();
  assert.deepEqual(board.writers().filter((one) => one.phase !== "finished"), [], "no run before dueAt");
  board.clock.at = Date.parse(readAt);
  await board.sweep();
  await board.tick();
  assert.deepEqual(board.writers().filter((one) => one.phase !== "finished").map(({ mode, checks }) => [mode, checks]), [["verify", ["HEY-33#1"]]], "a new verifier run at the first sweep after dueAt");
});

test("HEY-220: after three reads again the next one closes the check failed and files the follow-up", async () => {
  const board = world([check("HEY-33#1")], { merged });
  for (let read = 1; read <= 4; read += 1) {
    await readsAgain(board, read);
    board.clock.at += 2 * DAY;
  }
  const closed = board.checks()["HEY-33#1"];
  assert.deepEqual([closed.state, closed.closedBy], ["failed", "board"]);
  assert.match(closed.result ?? "", /^still not enough to decide after 3 reads again: still 3 of 7 days \(read 4\)$/);
  await board.sweep();
  assert.ok(board.writers().some((one) => one.mode === "quick"), "the usual follow-up is filed");
});
