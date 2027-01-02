/** The board and its competitions, over fakes: no model, no tracker and no code host. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "../../outcomes/outcome-record.ts";
import { ticketDirectory } from "../../pool/pool.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { whyNothingStarts } from "../../pool-start/start-holds.ts";
import { watchedKeys } from "../../pool-ticket-text/pool-ticket-text/watched-runs.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { runStall } from "../../stalls/detect.ts";
import { HOUR, NOW, queuedEvent, queueOf, run } from "../../stalls/stall-cases.test.support.ts";
import type { Program } from "../competition.types.ts";
import { board, briefOf, stageEnds, workersStarted } from "./board.test.support.ts";

const KEYS = ["NBF-1", "NBF-2", "NBF-3"];
const BUILT: Program = { key: "build-a", shareUsd: 3, end: { answer: { kind: "unfinished" }, usd: 1.5, tokens: 200, ms: 40 } };
const WINNER = { kind: "winner", candidate: "a", patch: "/patches/build-a.patch", reason: "every reviewer preferred it" } as const;

const folderOf = (made: Awaited<ReturnType<typeof board>>): string => made.entry("NBF-1").competing?.folder ?? "";

test("HEY-641: two selected tickets and one ordinary one, through a restart and a cancellation, start one worker each but the cancelled one none", async () => {
  const made = await board({ keys: KEYS, asking: ["NBF-1", "NBF-2"] });
  await made.pool.tick();
  assert.deepEqual(made.launches.map(({ key }) => key).toSorted(compareCodeUnits), ["NBF-1", "NBF-2"]);
  assert.deepEqual(KEYS.map((key) => made.entry(key).phase), ["queued", "queued", "running"]);
  assert.equal(waitNote(made.entry("NBF-1"), made.store.get().entries), "Two builds compete: checking");

  const restarted = made.restart();
  await restarted.tick();
  assert.equal(made.launches.length, 2, "a stage still alive is not started again");
  await restarted.remove("NBF-2");
  assert.deepEqual(made.stopped, ["NBF-2"]);
  stageEnds(folderOf(made), WINNER, [BUILT]);
  await restarted.tick();
  await restarted.tick();

  assert.deepEqual(workersStarted(made, KEYS).toSorted(compareCodeUnits), ["NBF-1", "NBF-3"]);
  assert.equal(made.entry("NBF-1").competing, undefined);
  assert.equal(made.launches.length, 2, "a step competes once");
});

test("HEY-641: a run that competes holds one slot", async () => {
  const made = await board({ keys: KEYS.slice(0, 2), max: 1 });
  await made.pool.tick();
  await made.pool.tick();
  assert.deepEqual(KEYS.slice(0, 2).map((key) => made.entry(key).phase), ["queued", "queued"]);
  assert.deepEqual(workersStarted(made, KEYS), []);
});

test("HEY-641: the winner's worker is given its patch and starting commit, and the run keeps what both builds used", async () => {
  const made = await board();
  await made.pool.tick();
  const folder = folderOf(made);
  assert.match(folder, /competition\/1$/);
  stageEnds(folder, WINNER, [BUILT]);
  await made.pool.tick();

  const brief = briefOf(made, "NBF-1");
  assert.match(brief, /## Start from the winning build/);
  assert.match(brief, /git switch --detach abc123/);
  assert.match(brief, /git apply --index \/patches\/build-a\.patch/);
  assert.deepEqual(made.entry("NBF-1").competition, { step: 1, folder, result: "winner", usd: 1.5, tokens: 200, ms: 40 });
});

test("HEY-641: a competition with no winner asks a person, records its cost, and Retry starts an ordinary run that needs a Decision to use a patch", async () => {
  const made = await board();
  await made.pool.tick();
  stageEnds(folderOf(made), { kind: "person", reason: "the reviewers disagree (a: /a.patch, b: /b.patch)" }, [BUILT]);
  await made.pool.tick();

  const { outcome } = made.entry("NBF-1");
  assert.equal(outcome?.kind, "needs-human");
  assert.match(outcome?.kind === "needs-human" ? outcome.reason ?? "" : "", /reviewers disagree \(a: \/a\.patch, b: \/b\.patch\)/);
  const [record] = latestOutcomes(readOutcomes(outcomesPath(made.settings.stateDir)));
  assert.deepEqual(record?.competition, { result: "person", usd: 1.5, tokens: 200, ms: 40 });
  assert.deepEqual(workersStarted(made, KEYS), []);

  made.store.set(retry(made.store.get(), "NBF-1", { now: 200 }));
  await made.pool.tick();
  assert.deepEqual(workersStarted(made, KEYS), ["NBF-1"]);
  assert.equal(made.launches.length, 1);
  assert.match(briefOf(made, "NBF-1"), /Use one of its patches only if a Decision on the ticket names it/);
  assert.equal(made.entry("NBF-1").competition?.isCounted, true);
});

test("HEY-641: a lost stage is started once more, and lost again the ordinary run starts", async () => {
  const made = await board();
  await made.pool.tick();
  made.live.clear();
  await made.pool.tick();
  assert.equal(made.launches.length, 2);
  assert.equal(made.entry("NBF-1").competing?.starts, 2);
  made.live.clear();
  await made.pool.tick();

  assert.equal(made.launches.length, 2);
  assert.deepEqual(workersStarted(made, KEYS), ["NBF-1"]);
  assert.equal(made.entry("NBF-1").competition?.result, "ordinary");
  assert.doesNotMatch(briefOf(made, "NBF-1"), /competed|winning build/);
});

test("HEY-641: turning the setting off stops the stage and starts the ordinary run", async () => {
  const made = await board();
  await made.pool.tick();
  made.setting.current = undefined;
  await made.pool.tick();

  assert.deepEqual(made.stopped, ["NBF-1"]);
  assert.deepEqual(workersStarted(made, KEYS), ["NBF-1"]);
});

test("HEY-641: the card says what the stage is doing", async () => {
  const made = await board();
  await made.pool.tick();
  const running: Program = { key: "build-a", shareUsd: 3, end: null };
  const noteAfter = async (programs: readonly Program[]) => {
    stageEnds(folderOf(made), null, programs);
    await made.pool.tick();
    return waitNote(made.entry("NBF-1"), made.store.get().entries);
  };
  assert.equal(await noteAfter([running]), "Two builds compete: building");
  assert.equal(await noteAfter([running, { ...running, key: "review-2-1" }]), "Two builds compete: reviewing round 2 of 2");
});

test("HEY-641: a plan that names no one repository starts the ordinary run", async () => {
  const nowhere = await board();
  nowhere.store.set({ ...nowhere.store.get(), entries: nowhere.store.get().entries.map(({ plannedRepo: _none, ...entry }) => entry) });
  await nowhere.pool.tick();
  assert.deepEqual([nowhere.launches.length, nowhere.entry("NBF-1").phase], [0, "running"]);
});

test("HEY-641: the stage is asked to build the ticket in its repository's clone, from its default branch, with the ticket's files", async () => {
  const made = await board();
  await made.pool.tick();
  const [launch] = made.launches;
  const request = JSON.parse(readFileSync(launch.request, "utf8"));
  const folder = folderOf(made);
  assert.deepEqual([request.repository, request.clone, request.base, request.folder, request.step, request.model, request.effort, request.ticket.key, request.ticket.branch],
    ["nbl-ui-netbox", "/repos/nbl-ui-netbox", "main", folder, null, "sonnet", "high", "NBF-1", "nbf-1"]);
  assert.deepEqual(request.attachments, [join(folder, "files", "NBF-1-plan-a.md")]);
  assert.equal(launch.minutes, 30);
});

test("HEY-641: a stage that does not start is tried once more, and then the ordinary run starts", async () => {
  const made = await board();
  made.stage.start = async () => { throw new Error("systemd did not start it"); };
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").competing?.starts, 1);
  await made.pool.tick();
  await made.pool.tick();

  assert.deepEqual(workersStarted(made, KEYS), ["NBF-1"]);
  assert.equal(made.entry("NBF-1").competition?.result, "ordinary");
});

test("HEY-641: a run stopped while its request is made starts no stage", async () => {
  const made = await board();
  const { download } = made.source;
  let isStopped = false;
  made.source.download = async (ticket, directory) => {
    if (!directory.endsWith("files")) return download(ticket, directory);
    isStopped = true;
    made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, phase: "finished" as const })) });
    return [];
  };
  await made.pool.tick();
  assert.equal(isStopped, true, "the stop came while the request was made");
  assert.deepEqual(made.launches, []);
  const request = join(ticketDirectory(made.settings, "NBF-1"), "competition", "1", "request.json");
  assert.equal(existsSync(request), false, "the step has not competed");
});

test("HEY-641: a stage whose process cannot be asked about is given up, and does not hold the run for good", async () => {
  const made = await board();
  await made.pool.tick();
  made.stage.isLive = async () => { throw new Error("systemd did not answer"); };
  await made.pool.tick();
  await made.pool.tick();

  assert.deepEqual(made.stopped, ["NBF-1"]);
  assert.deepEqual(workersStarted(made, KEYS), ["NBF-1"]);
});

test("HEY-641: a stage stopped from outside the board starts the ordinary run, and says so", async () => {
  const made = await board();
  await made.pool.tick();
  stageEnds(folderOf(made), { kind: "cancelled", reason: "the ticket was removed" });
  await made.pool.tick();

  assert.equal(made.entry("NBF-1").competition?.result, "ordinary");
  assert.match(JSON.stringify(made.store.get().runLog), /stopped from outside the board/);
});

test("HEY-641: a paused board does not start a lost stage again, and one that is unpaused does", async () => {
  const made = await board();
  await made.pool.tick();
  made.live.clear();
  made.store.set({ ...made.store.get(), paused: true });
  await made.pool.tick();
  assert.equal(made.launches.length, 1);

  made.store.set({ ...made.store.get(), paused: false, allowance: { until: Date.now() + 10 ** 9 } as unknown as Queue["allowance"] });
  await made.pool.tick();
  assert.equal(made.launches.length, 1, "nor while the Claude allowance is spent");

  made.store.set({ ...made.store.get(), allowance: undefined });
  await made.pool.tick();
  assert.equal(made.launches.length, 2);
});

test("HEY-641: a ticket closed while its builds run is taken off the board, and they are stopped", async () => {
  const made = await board();
  await made.pool.tick();
  made.source.stateTypes = async (keys) => new Map(keys.map((key) => [key, "canceled"] as const));
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, competing: entry.competing && { ...entry.competing, since: entry.competing.since - 600_000 } })) });
  await made.pool.tick();

  assert.deepEqual(made.stopped, ["NBF-1"]);
  assert.deepEqual(made.store.get().entries, []);
});

test("HEY-641: a competing run is not listed as stalled, is not said to be held by nothing, and is not watched for a new plan", () => {
  const competing = { step: 1, folder: "/f", since: 0, starts: 1, doing: "building" };
  const queue = queueOf([run("A11-1", "queued", { queuedAt: NOW - 4 * HOUR, competing, plannedAgainst: "text" })], { "A11-1": [queuedEvent(4 * HOUR)] });
  assert.deepEqual(runStall(queue.entries[0], { queue, pulls: new Map(), now: NOW, timeouts: { run: 3, pull: 3 } }), { signal: null });
  assert.equal(whyNothingStarts(queue, { load: 0, cores: 8, now: NOW }), "1 queued with free slots, and none starts: A11-1 (two builds compete: building)");
  assert.deepEqual(watchedKeys({ store: { get: () => queue } } as unknown as PoolContext), []);
});

test("HEY-641: a run removed while its stage is being started leaves no stage running", async () => {
  const made = await board();
  made.stage.start = async ({ key }) => {
    await made.pool.remove(key);
    made.live.add(key);
  };
  await made.pool.tick();

  assert.deepEqual([...made.live], []);
  assert.deepEqual(made.store.get().entries, []);
});

test("HEY-641: a later step of a plan competes in its own folder, is asked for that step only, and its worker is given that winner", async () => {
  const made = await board();
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, steps: [{ step: 1, prs: [], mergedAt: 1 }] as unknown as Entry["steps"] })) });
  await made.pool.tick();
  const folder = folderOf(made);
  assert.match(folder, /competition\/2$/);
  assert.match(JSON.parse(readFileSync(made.launches[0].request, "utf8")).ticket.description, /Build step 2 of the plan only/);
  stageEnds(folder, WINNER, [BUILT]);
  await made.pool.tick();

  assert.match(briefOf(made, "NBF-1"), /## Start from the winning build/);
});
