/** HEY-530: a run of step 3 of 4 whose pull request merges while it waits is told, ends, and step 4 is queued with no refresh of the tracker's timer. The real pool over the contract's in-memory tracker and code host. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run, seedMerged, world } from "../../pool-tracker/pool-blocker-cleared.test.support.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool.ts";

const URL = "https://github.com/a11ign/agent-org/pull/244";
const MIN = 60_000;
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A further part of step 3 of 4, running, with a way to write its outcome and to merge its pull request, whose body says it is a part. */
async function runningPart() {
  const clock = { ms: Date.UTC(2026, 11, 28, 4, 0, 0) };
  const made = world(() => clock.ms);
  const [queued] = made.store.get().entries;
  const steps = [1, 2].map((step) => ({ step, of: 4, prs: [] }));
  made.store.set({ ...made.store.get(), entries: [{ ...queued, steps, continues: { remains: "step 2 of 4", prs: [], part: { step: 3, of: 4 } } }] });
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  const write = async (outcome: Record<string, unknown>) => {
    const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock.ms), new Date(clock.ms));
    made.status.set(herdrName("NBF-1"), "idle");
    await made.pool.tick();
    await settle();
  };
  const merge = () => {
    made.store.set({ ...made.store.get(), entries: [{ ...run(made), opened: [{ repo: "agent-org", url: URL }] }] });
    seedMerged(made.codeHost, URL, "Refs NBF-1\n\nPartial: step 2 of 4\nPart-of: step 3 of 4\n");
    made.tracker.linkPull("NBF-1", URL, "merged");
  };
  const pass = async () => { clock.ms += MIN; await made.pool.tick(); await settle(); };
  const sent = () => made.herdr.calls.filter((call) => call.includes("prompt")).map((call) => String(call.at(-1)));
  const prompts = () => sent().filter((prompt) => prompt.includes("merged, so your wait is over"));
  return { made, write, merge, pass, prompts };
}

/** {@link runningPart}, idle on a `working` note when its pull request merges. */
async function waitingOnBreakCheck() {
  const part = await runningPart();
  await part.write({ kind: "working", reason: "the break check is running", waitingOn: "the break check", until: "2026-12-29T00:00:00Z" });
  part.merge();
  return part;
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await flush();
}

const OUTCOMES = {
  "ready-pr": { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: URL }], reason: "merged", partial: "step 3 of 4" },
  checked: { kind: "checked", reason: "merged", finished: false, left: "The next step of the plan.", who: "the board: queue step 4 of 4" },
};

for (const [kind, outcome] of Object.entries(OUTCOMES)) {
  test(`HEY-530: a run of step 3 of 4 ends as ${kind} after its merge, and step 4 is queued without a person`, async () => {
    const { made, write, pass, prompts } = await waitingOnBreakCheck();
    await pass();
    await pass();
    assert.equal(prompts().length, 1, "the worker is told once that its pull request merged");
    assert.ok(prompts()[0].includes(`a11ign/agent-org #244 (${URL}) has merged`), prompts()[0]);
    await write(outcome);
    await settle();
    assert.deepEqual([run(made).phase, run(made).steps?.at(-1)?.step, run(made).continues], ["queued", 3, undefined]);
    assert.equal(reasonOf(run(made)).line, "step 3 of 4 merged; step 4 queued");
    await made.pool.tick();
    const directory = ticketDirectory(made.settings, "NBF-1");
    assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /step 4 of 4/i);
  });
}

test("HEY-530: a run that ends on its merged pull request with no note before has step 4 queued with no timer's refresh", async () => {
  const { made, write, merge } = await runningPart();
  merge();
  await write(OUTCOMES["ready-pr"]);
  await settle();
  assert.deepEqual([run(made).phase, run(made).steps?.at(-1)?.step], ["queued", 3]);
});
