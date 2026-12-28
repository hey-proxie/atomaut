/** HEY-452: on the real pool, a narrowing the plan names is judged and written into the ticket's Decisions before the plan is attached and any building run starts. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { NARROWED_HEADING } from "../../narrowed-lines/narrowed-lines.ts";
import { ATTACH_WAITS_MS } from "../../outside-calls/attach-retry.ts";
import { parseStamp } from "../../plan-claims/plan-stamp.ts";
import { createSettledPool, poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import { MOVED_HEADING } from "../../pool-ticket-text/after-merge-move.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { enqueue } from "../../queue/queue-entries-and-outcomes.ts";
import { pauseQueue, resumeQueue } from "../../queue/queue-transitions.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { descriptionHash } from "../../ticket-source/ticket-read.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import type { QueueStore } from "../pool.ts";
import { batchDirectory, herdrName } from "../pool.ts";
import { dateOf } from "../pool-answer.ts";
import { fakeHerdr } from "../pool-fixture.ts";
import type { TicketTextUpdate } from "./pool-after-merge-move.types.ts";
import type { NarrowedOptions } from "./pool-narrowed-lines.types.ts";

const KEY = "NBF-1";
const OTHER = "NBF-2";
const LINE = "A queued round starts before new tickets queued earlier.";
const RELEASE_LINE = "A real macOS update is quoted.";
const DESCRIPTION = ["Fix the queue.", "", "## Done-when", "", `* ${LINE}`, `* ${RELEASE_LINE}`, ""].join("\n");
const READS = "A queued round starts before new tickets queued earlier that are not urgent.";
const WHY = "an urgent ticket is urgent because something is broken";
const ENTRY = `* **Decision:** The plan narrows "${LINE}". It reads: "${READS}" Why: ${WHY}`;
const narrowedSection = (line = LINE): string => `${NARROWED_HEADING}\n\n- \`${line}\`\n  - Reads: ${READS}\n  - Why: ${WHY}\n`;
const plan = (...sections: string[]): string => `# Fit\n\n${sections.join("\n")}\n## Paths\n\n- \`atomaut:src/fit.ts\`\n`;
const START = Date.now() + 3_600_000;
const settled = () => poolWorkSettled();
const networkBlip = () => new TypeError("fetch failed", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });

/** A pool over a planning run of NBF-1 (and NBF-2 with `batch`) whose plan is `text`, that has written `planned`, against a tracker that holds the tickets, whose attach `attempt` sees, and a judge that answers as `judge` says. After that the next `refusedReads` reads fail with a 429, and `whileJudging` may stop the run while the judge is asked. Paused after its first tick. */
async function planned(text: string, { batch = false, attempt = () => {}, judge = () => "keeps", refusedReads = 0, whileJudging }: NarrowedOptions = {}) {
  const root = temporaryDirectory("ticket-narrowed-lines-");
  const settings = parseTicketSettings({ clones: { "agent-org": "/repos/agent-org" }, stateDir: join(root, "state"),
    tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: batch ? "plan {keys} into {dir}" : "plan {key} into {dir}", state: "Planned" } } });
  const tracker = createFakeTracker([fakeTicket(KEY, { description: DESCRIPTION }), fakeTicket(OTHER, { description: DESCRIPTION })]);
  const writes: string[] = [];
  const order: string[] = [];
  const prompts: string[] = [];
  let attaches = 0;
  let refusals = 0;
  const stopper = { stop: () => {} };
  const source: TicketSource = { ...tracker,
    read: async (key) => { if (refusals-- > 0) throw Object.assign(new Error("Linear answered 429"), { status: 429 }); return tracker.read(key); },
    attachPlan: async (key, files, state) => { order.push(`attach ${key}`); attempt(++attaches, key); return tracker.attachPlan(key, files, state); },
    updateTicketText: async (key: string, update: TicketTextUpdate) => { order.push(`write ${key}`); writes.push(update.description ?? ""); return tracker.updateTicketText(key, update); } };
  const narrowingJudge = async (prompt: string) => {
    prompts.push(prompt);
    whileJudging?.(stopper.stop);
    const verdict = judge(prompts.length);
    const stdout = verdict === "unreadable" ? "no idea" : JSON.stringify({ type: "result", result: JSON.stringify({ narrowings: [{ n: 1, verdict, why: "Urgent work is what the round must not delay." }] }) });
    return { status: 0, stdout, stderr: "" };
  };
  const keys = batch ? [KEY, OTHER] : [KEY];
  let queue: Queue = resumeQueue(enqueue(emptyQueue(2), keys.map((key) => present(tracker.ticketOf(key), "the tracker ticket of a queued key")), { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: { keys: new Set(keys), choice: { model: "opus", effort: "max" }, batch } }));
  const store: QueueStore = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const status = new Map<string, string>();
  const herdr = fakeHerdr(status);
  const clock = { now: START };
  const pool = createSettledPool(store, { settings, source, narrowingJudge, ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: herdr.run, hostFile: "/work/.agent-org/host.json", now: () => clock.now, load: () => ({ load: 1, cores: 14 }),
    transcriptsRoot: join(root, "transcripts"), wait: async () => {}, pluginRecord: join(root, "no-plugin-record.json"), codeHost: createFakeCodeHost() });
  await pool.tick();
  store.set(pauseQueue(store.get()));
  refusals = refusedReads;
  stopper.stop = () => store.set({ ...store.get(), entries: store.get().entries.map((each) => ({ ...each, phase: "finished" as const, finishedAt: START })) });
  const directory = batch ? batchDirectory(settings, "b0-0") : ticketDirectory(settings, KEY);
  const planOf = (key: string): string => join(directory, "plan", ...(batch ? [key] : []), `${key}-0001-plan-fit.md`);
  for (const key of keys) {
    mkdirSync(join(planOf(key), ".."), { recursive: true });
    writeFileSync(planOf(key), key === KEY ? text : plan());
  }
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  status.set(herdrName(batch ? "b0-0" : KEY), "idle");
  const tick = async (after = 0) => { clock.now += after; await pool.tick(); await settled(); };
  const entry = (key = KEY) => present(queue.entries.find((item) => item.ticket.key === key), "the queue entry of a ticket key");
  const reason = (key = KEY) => { const { outcome } = entry(key); return outcome?.kind === "needs-human" ? outcome.reason : ""; };
  const sent = () => herdr.calls.filter((arguments_) => arguments_.includes("agent") && arguments_.includes("prompt")).map((arguments_) => String(arguments_.at(-1)));
  const takeForAnOlderReleasesCard = () => store.set({ ...store.get(), entries: store.get().entries.map((each) => ({ ...each, toolVersion: "v0.0.1" })) });
  return { takeForAnOlderReleasesCard, tick, entry, reason, sent, writes, order, prompts, store, planFile: planOf(KEY), held: () => present(tracker.ticketOf(KEY), "the tracker ticket of the main key").description };
}

test("HEY-452: a plan with one narrowing puts it, quoted, in the ticket's Decisions once, before the plan is attached and the ticket queued to be worked", async () => {
  const made = await planned(plan(narrowedSection()));
  await made.tick();
  assert.deepEqual(made.order, ["write NBF-1", "attach NBF-1"]);
  assert.ok(made.held().includes(`## Decisions (the planner, ${dateOf(START)})\n\n${ENTRY}\n`));
  assert.equal(made.held().split("The plan narrows").length, 2);
  assert.deepEqual([made.entry().phase, made.entry().planned, made.entry().outcome], ["queued", true, undefined]);
  assert.equal(made.entry().ticket.description, made.held(), "the building run is briefed with the entry");
  assert.equal(parseStamp(readFileSync(made.planFile, "utf8"))?.hash, descriptionHash(made.held()));
  assert.equal(made.prompts.length, 1);
  assert.ok(made.prompts[0].includes(LINE) && made.prompts[0].includes(READS) && made.prompts[0].includes("Fix the queue."));
});

test("HEY-452: an attach tried again after a network failure writes one entry and asks the judge once", async () => {
  const made = await planned(plan(narrowedSection()), { attempt: (n) => { if (n === 1) throw networkBlip(); } });
  await made.tick();
  await made.tick(ATTACH_WAITS_MS[0]);
  assert.deepEqual([made.writes.length, made.prompts.length, made.entry().planned], [1, 1, true]);
  assert.equal(made.held().split("The plan narrows").length, 2);
  assert.equal(parseStamp(readFileSync(made.planFile, "utf8"))?.hash, descriptionHash(made.held()));
});

test("HEY-452: a plan with no narrowing writes nothing and asks no judge", async () => {
  const made = await planned(plan());
  await made.tick();
  assert.deepEqual([made.order, made.prompts, made.held()], [["attach NBF-1"], [], DESCRIPTION]);
});

test("HEY-452: a narrowing that gives up what the ticket is for goes to Needs you as contradicts: nothing is written or attached", async () => {
  const made = await planned(plan(narrowedSection()), { judge: () => "gives-up" });
  await made.tick();
  const { outcome } = made.entry();
  assert.equal(outcome?.kind === "needs-human" ? outcome.escalation : undefined, "contradicts");
  assert.ok(made.reason().includes(LINE) && made.reason().includes(READS) && made.reason().includes("Urgent work is what"));
  assert.deepEqual([made.order, made.held()], [[], DESCRIPTION]);
});

test("HEY-452: a judge that gives no usable answer twice parks the plan off the list, and nothing is written", async () => {
  const made = await planned(plan(narrowedSection()), { judge: () => "unreadable" });
  await made.tick();
  assert.match(made.reason(), /^Off the escalation list: the check of the plan's narrowed lines could not run/);
  assert.deepEqual([made.prompts.length, made.order, made.entry().planned ?? false], [2, [], false]);
});

test("HEY-452: a judge that fails once and then answers keeps lets the entry be written", async () => {
  const made = await planned(plan(narrowedSection()), { judge: (call) => (call === 1 ? "unreadable" : "keeps") });
  await made.tick();
  assert.deepEqual([made.prompts.length, made.writes.length, made.entry().planned], [2, 1, true]);
});

test("HEY-452: a plan with a move and a narrowing writes the ticket once, with both", async () => {
  const move = `${MOVED_HEADING}\n\n- \`${RELEASE_LINE}\` — release — a verifier run\n`;
  const made = await planned(plan(move, narrowedSection()));
  await made.tick();
  assert.equal(made.writes.length, 1);
  assert.ok(made.held().includes("is an After-merge check") && made.held().includes(ENTRY));
  assert.equal(parseStamp(readFileSync(made.planFile, "utf8"))?.hash, descriptionHash(made.held()));
});

test("HEY-452: in a batch a member whose narrowing gives up the ticket is parked, and the other is planned", async () => {
  const made = await planned(plan(narrowedSection()), { batch: true, judge: () => "gives-up" });
  await made.tick();
  assert.match(made.reason(), /gives up what it is for/);
  assert.deepEqual([made.entry(OTHER).planned, made.entry(OTHER).outcome, made.order], [true, undefined, [`attach ${OTHER}`]]);
});

test("HEY-452: a quote the ticket lacks goes back to the planner, and nothing is judged, written or attached", async () => {
  const made = await planned(plan(narrowedSection("A queued round starts")));
  await made.tick();
  assert.match(made.sent()[0] ?? "", /the ticket holds no whole sentence or bullet "A queued round starts"/);
  assert.deepEqual([made.order, made.prompts, made.entry().outcome], [[], [], undefined]);
});

test("HEY-452: a parked plan taken again on a new release goes through the judge too", async () => {
  let verdict: "gives-up" | "keeps" = "gives-up";
  const made = await planned(plan(narrowedSection()), { judge: () => (verdict === "gives-up" ? "unreadable" : verdict) });
  await made.tick();
  const park = () => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, resettledOn: undefined, toolVersion: "v0.1.0" })) });
  park();
  verdict = "keeps";
  await made.tick();
  assert.deepEqual([made.prompts.length, made.writes.length, made.entry().planned], [3, 1, true]);
});

test("HEY-452: a ticket that cannot be read for the judge is parked off the list, so no narrowing is written unjudged", async () => {
  const made = await planned(plan(narrowedSection()), { refusedReads: 1 });
  await made.tick();
  assert.match(made.reason(), /^Off the escalation list: .*the ticket could not be read/);
  assert.deepEqual([made.order, made.prompts], [[], []]);
});

test("HEY-452: a batch stopped while the judge was asked has nothing written or attached for the stopped member", async () => {
  const made = await planned(plan(narrowedSection()), { batch: true, whileJudging: (stop) => stop() });
  await made.tick();
  const isStopped = !made.order.includes("write NBF-1") && !made.order.includes("attach NBF-1");
  assert.ok(isStopped, made.order.join(", "));
});

test("HEY-452: a parked plan whose narrowing is judged on the recheck to give up the ticket is not attached, and its card says contradicts", async () => {
  const made = await planned(plan(narrowedSection()), { judge: (asked) => (asked <= 2 ? "unreadable" : "gives-up") });
  await made.tick();
  made.takeForAnOlderReleasesCard();
  await made.tick();
  assert.match(made.reason(), /gives up what it is for/);
  assert.deepEqual(made.order, []);
});

test("HEY-452: a parked plan the recheck cannot judge either keeps its card as it was", async () => {
  const made = await planned(plan(narrowedSection()), {
    judge: (asked) => {
      if (asked > 2) throw new Error("no model today");
      return "unreadable";
    },
  });
  await made.tick();
  made.takeForAnOlderReleasesCard();
  await made.tick();
  assert.equal(made.prompts.length, 4);
  assert.match(made.reason(), /the model's answer could not be read/);
});
