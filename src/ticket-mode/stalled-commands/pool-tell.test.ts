// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the transcripts are fakes; nothing is spawned
/** HEY-367: the pool tells a run of its stalled command only when it waits on that background shell, and once */
import assert from "node:assert/strict";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { liveRuns } from "../claude-account/allowance-fixture.ts";
import { agentStarted, shellEnded, shellStarted } from "../background-work/background-transcript-fixture.ts";
import { logOf } from "../queue/run-log.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { WaitingRunOptions } from "./pool-tell.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";

const KEY = "NBF-1";
const UNIT = runUnitName(KEY);
const TASK = "b5005kl0z";
const NOTICE = { task: TASK, text: `Your background command \`node hang.js\` (background task ${TASK}) has stood still.` };

/** The job service's client, stood in for: the declared job still runs. A unit test starts no program. */
const waitSeams = { fleetJobStatus: async () => JSON.stringify({ id: "fj-2026-1025-a", state: "running" }) };

/** NBF-1 idle on a `working` note with `transcript` on disk, as the pass of a board that reads jobs from {@link waitSeams} leaves it. `note` is what else the note holds. */
async function waitingRun({ transcript = shellStarted, note = {} }: WaitingRunOptions = {}) {
  const run = await liveRuns([KEY], 1);
  run.write(KEY, `${transcript.join("\n")}\n`);
  run.status(KEY, "idle");
  const outcome = join(ticketDirectory(run.settings, KEY), "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the tests run", ...note }));
  utimesSync(outcome, new Date(run.now()), new Date(run.now()));
  const pool = run.restart({ waitSeams });
  await pool.tick();
  const typed = () => run.prompts().filter((prompt) => prompt.includes(NOTICE.text)).length;
  const advance = () => pool.tick();
  return { ...run, pool, advance, typed };
}

test("HEY-367: a run waiting on the shell is told, and its log keeps the line", async () => {
  const run = await waitingRun();
  assert.equal(await run.pool.tellStalledCommand(UNIT, NOTICE), "told");
  assert.equal(run.typed(), 1);
  const events = logOf(run.store.get(), KEY).filter((event) => event.kind === "pane-input");
  assert.equal(events.length, 1);
});

test("HEY-367: a second call, and a call on a pool made again from the same queue, type nothing more", async () => {
  const run = await waitingRun();
  await run.pool.tellStalledCommand(UNIT, NOTICE);
  assert.notEqual(await run.pool.tellStalledCommand(UNIT, NOTICE), "told");
  const again = run.restart({ waitSeams });
  await again.tick();
  assert.notEqual(await again.tellStalledCommand(UNIT, NOTICE), "told");
  assert.equal(run.typed(), 1);
});

test("HEY-367: a run whose note declares a fleet job is told nothing", async () => {
  const run = await waitingRun({ note: { waitingOn: [{ fleetJob: "fj-2026-1025-a" }] } });
  assert.equal(await run.pool.tellStalledCommand(UNIT, NOTICE), "later");
  assert.equal(run.typed(), 0);
});

test("HEY-367: a run whose agent is at work is asked again later", async () => {
  const run = await waitingRun();
  run.status(KEY, "working");
  await run.advance();
  assert.equal(await run.pool.tellStalledCommand(UNIT, NOTICE), "later");
  assert.equal(run.typed(), 0);
});

test("HEY-367: a task that is no live background shell, a Monitor or an ended shell, is never told", async () => {
  const run = await waitingRun({ transcript: agentStarted });
  assert.equal(await run.pool.tellStalledCommand(UNIT, NOTICE), "never");
  run.write(KEY, `${shellEnded.join("\n")}\n`);
  assert.equal(await run.pool.tellStalledCommand(UNIT, NOTICE), "never");
  assert.equal(run.typed(), 0);
});

test("HEY-367: a pane that shows a dialog, and a transcript that cannot be read, refuse", async () => {
  const run = await waitingRun();
  run.herdr.screens.set("w1:p1", " Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel");
  assert.equal(await run.pool.tellStalledCommand(UNIT, NOTICE), "refused");
  run.herdr.screens.delete("w1:p1");
  rmSync(join(run.root, "transcripts"), { recursive: true, force: true });
  assert.equal(await run.pool.tellStalledCommand(UNIT, NOTICE), "refused");
  assert.equal(run.typed(), 0);
});

test("HEY-367: a unit the queue does not name is told nothing", async () => {
  const run = await waitingRun();
  assert.equal(await run.pool.tellStalledCommand("agent-org-run-NBF_9", NOTICE), "later");
});
