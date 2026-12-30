/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { finish, pauseQueue, queuePublish, respond } from "../../queue/queue-transitions.ts";
import { READ_RETRY_MS } from "../../queue/waits/start-reads.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { parkedReview, PUBLISH, publishing, readRatherReady, readyRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { planFiles } from "../fixtures/pull-and-reviewer-fixture/plan-files.test.support.ts";
import { agentIs, captureStderr, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { herdrName, publishDirectory, publishResult, ticketDirectory } from "../pool.ts";

/**
 * A tracker whose download writes each ticket's plan file, which declares the paths `paths` gives it as its `## Paths` section. `refuse` runs
 * before each download, so a test can make the tracker refuse one.
 */
/** `max` workers, the tickets of `paths` queued, and one pass of the pool: `down` names the tickets whose plans cannot be downloaded (A11-125). */
async function queuedWithPlans(max: number, paths: Record<string, string[]>, down: Set<string>) {
  const clock = { now: 100 };
  const context = setup({ max, keys: Object.keys(paths), tickets: { plan: String.raw`-plan-[^/]*\.md$` }, source: planFilesDown(paths, down), now: () => clock.now });
  await context.pool.tick();
  return { ...context, clock };
}

/**
 * `planFiles`, whose download refuses the tickets in `down`, as a link that is gone does.
 * @param paths the paths each ticket's plan declares, keyed by ticket key
 * @param down the keys of the tickets whose download is refused
 */
function planFilesDown(paths: Record<string, string[]>, down: Set<string>): TicketSource {
  return planFiles(paths, (key) => {
    if (down.has(key)) throw new Error("the attachment link is gone");
  });
}

test("A11-117: a pull request whose file list was cut short holds only the files listed, so a run whose own paths are not among them starts beside it", async () => {
  const listed = feedbackPull({ files: ["src/ticket-mode/server.ts"] });
  await eachCaseAsync(([
    ["every file was listed and none is NBF-2's: it starts", listed, "running"],
    ["the files run past the pages read, and NBF-2's is not among those read: it starts", feedbackPull({ files: ["src/ticket-mode/server.ts"], more: true }), "running"],
    ["the page of files did not come back at all, so none is listed: it starts", { ...listed, files: undefined }, "running"],
    ["the page of files came back in another shape, so none is listed: it starts", { ...listed, files: { nodes: "all of them" } }, "running"],
    ["a file among those read is NBF-2's: it waits on the listed file", feedbackPull({ files: ["src/unrelated.ts"], more: true }), "queued"],
  ] as const), async ([why, pull, phase]) => {
    const gh = ghFor({ 1: pull });
    const { pool, entry, store, status } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, gh: gh, source: planFiles({
      "NBF-1": ["nbl-ui-netbox:src/a.ts"], "NBF-2": ["nbl-ui-netbox:src/unrelated.ts"],
    }) });
    await pool.tick();
    status.delete(herdrName("NBF-1"));
    store.set(finish(store.get(), "NBF-1", { outcome: { kind: "draft-pr", prs: [approvedPr] }, now: 150 }));
    await captureStderr(async () => { await pool.watchFeedback(); });
    await pool.tick();
    assert.equal(entry("NBF-2").phase, phase, why);
    if (phase === "queued") assert.equal(waitNote(entry("NBF-2"), store.get().entries), "Waits on NBF-1 #1: both touch src/unrelated.ts; still held: its pull request is not merged");
  });
});

test("A11-117: two queued tickets in one repository whose plans list .acceptance/ and .changeset/ and different source files both start at once, neither waiting", async () => {
  const scaffold = ["nbl-ui-netbox:.acceptance/", "nbl-ui-netbox:.changeset/"];
  const { pool, entry, store } = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, source: planFiles({
    "NBF-1": [...scaffold, "nbl-ui-netbox:src/a.ts"], "NBF-2": [...scaffold, "nbl-ui-netbox:src/b.ts"],
  }) });
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["running", "running"], "both start at once");
  assert.deepEqual([waitNote(entry("NBF-1"), store.get().entries), waitNote(entry("NBF-2"), store.get().entries)], [null, null], "neither waits");
});

test("A11-125: a plan that cannot be downloaded waits and says why, and the rest start, its run taking no slot", async () => {
  const down = new Set(["NBF-1"]);
  const { pool, entry, store, clock, status } = await queuedWithPlans(2, { "NBF-1": ["nbl-ui-netbox:src/a.ts"], "NBF-2": ["nbl-ui-netbox:src/b.ts"], "NBF-3": ["nbl-ui-netbox:src/c.ts"] }, down);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase, entry("NBF-3").phase], ["queued", "running", "running"], "the two slots go to the two whose plans are read");
  assert.equal(entry("NBF-1").pathsFailure, "the attachment link is gone");
  assert.equal(runStatus(entry("NBF-1"), store.get().entries), "blocked", "the run shows Blocked");
  assert.equal(waitNote(entry("NBF-1"), store.get().entries), "Waits: its plan could not be downloaded (the attachment link is gone); the board asks again at 00:00Z");
  down.clear();
  for (const key of ["NBF-2", "NBF-3"]) status.set(herdrName(key), "working");
  await pool.tick();
  assert.equal(entry("NBF-1").pathsFailure, "the attachment link is gone", "not asked again before the time it named");
  clock.now += READ_RETRY_MS;
  await pool.tick();
  assert.equal(entry("NBF-1").pathsFailure, undefined, "read at the retry, the failure is cleared");
  assert.equal(entry("NBF-1").phase, "queued", "it still waits for a slot: the other two hold both");
});

test("A11-125: overlapping runs still never start in one pass while another ticket's plan fails", async () => {
  const down = new Set(["NBF-1"]);
  const { pool, entry, store, clock, status } = await queuedWithPlans(3, { "NBF-1": ["nbl-ui-netbox:src/z.ts"], "NBF-2": ["nbl-ui-netbox:src/a.ts"], "NBF-3": ["nbl-ui-netbox:src/a.ts"] }, down);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase, entry("NBF-3").phase], ["queued", "running", "queued"], "NBF-3 shares src/a.ts with NBF-2, and waits for it");
  assert.equal(waitNote(entry("NBF-3"), store.get().entries), "Waits on NBF-2: both touch src/a.ts; still held: it is at work");
  down.clear();
  for (const key of ["NBF-2", "NBF-3"]) status.set(herdrName(key), "working");
  clock.now += READ_RETRY_MS;
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "read later, NBF-1 shares no path with NBF-2 and starts beside it");
  assert.equal(entry("NBF-3").phase, "queued", "NBF-3 still waits for NBF-2");
});

/** A publish run that has had its one automatic retry (A11-494), so its next failure is its end. */
const RETRY_SPENT = { retried: { failure: "earlier", at: 0 } };

test("Publish starts one publish run in a folder of its own, on haiku at low effort, with the hook's mark naming the connectors only it may call", async () => {
  const { fakeHerdr, publish, pdir } = await publishing();
  assert.equal(publish.phase, "running", "it starts though workers are paused");
  const start = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start")), "the herdr call starting the publish run");
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(tail[0], `Read ${pdir}/brief.md and follow it.`);
  assert.ok(tail.join(" ").includes("--model haiku --effort low"));
  const publishRunPath = join(pdir, "publish-run");
  assert.deepEqual(JSON.parse(readFileSync(publishRunPath, "utf8")), { connectors: PUBLISH.publish.connectors });
  assert.ok(readFileSync(join(pdir, "brief.md"), "utf8").includes(`all in one go: ${approvedPr.url}. Then write ${pdir}/published.json`));
});

test("a started publish run records its workspace and pane, which the board's page links for each run it posts", async () => {
  const { publish } = await publishing();
  assert.deepEqual([publish.workspace, publish.pane], ["w3", "w3:p1"]);
});

test("a publish run that writes published marks each run it posted Published, linking the first message, and closes its workspace", async () => {
  const { pool, status, entry, fakeHerdr, store, name, pdir, publish } = await publishing();
  status.set(name, "working");
  await pool.tick();
  writeFileSync(join(pdir, "published.json"), JSON.stringify({ links: ["https://x.slack.com/archives/C1/p1", "https://x.slack.com/archives/C2/p2"] }));
  writeFileSync(join(pdir, "outcome.json"), JSON.stringify({ kind: "published" }));
  status.set(name, "idle");
  await pool.tick();
  assert.deepEqual(entry("NBF-1").published, { link: "https://x.slack.com/archives/C1/p1", at: 100 });
  assert.equal(runStatus(entry("NBF-1")), "published");
  assert.equal(store.get().publish?.phase, "finished");
  assert.equal(closes(fakeHerdr, present(publish.workspace, "the workspace of the publish run")), 1);
});

test("a publish run that fails leaves its runs Ready to merge and says why", async () => {
  await eachCaseAsync(([
    [{ kind: "needs-human", reason: "no channel for nbl-ui-netbox" }, null, "no channel for nbl-ui-netbox"],
    [{ kind: "published" }, null, "does not hold"],
    [{ kind: "published" }, { links: ["not a link"] }, "does not hold"],
  ] as const), async ([outcome, links, why]) => {
    const { pool, status, entry, store, name, pdir } = await publishing();
    status.set(name, "working");
    await pool.tick();
    if (links !== null) writeFileSync(join(pdir, "published.json"), JSON.stringify(links));
    writeFileSync(join(pdir, "outcome.json"), JSON.stringify(outcome));
    status.set(name, "idle");
    await pool.tick();
    assert.equal(runStatus(entry("NBF-1")), "ready-to-merge", why);
    assert.match(store.get().publish?.failure ?? "", new RegExp(why));
  });
});

test("a publish run's outcome is read with its links file: needs-human and any other kind are failures, and links must be web addresses", () => {
  const directory = temporaryDirectory("ticket-publish-result-");
  assert.deepEqual(publishResult("{", directory), { failure: "its outcome file could not be read: {" });
  assert.deepEqual(publishResult("null", directory), { failure: "its outcome file could not be read: null" });
  assert.deepEqual(publishResult(JSON.stringify({ kind: "reviewed" }), directory), { failure: 'it wrote the outcome "reviewed", which a publish run cannot end on' });
  writeFileSync(join(directory, "published.json"), JSON.stringify({ links: [] }));
  assert.deepEqual(publishResult(JSON.stringify({ kind: "published" }), directory), { links: [] }, "a channel that gave no link still published");
});

test("a parked run that wrote a new outcome while a dialog waits on a person is left for the person, and settles once its agent is idle", async () => {
  const { pool, entry, dir: directory, status } = await parkedReview();
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  await agentIs({ pool, status }, herdrName("NBF-1"), "blocked");
  assert.deepEqual([entry("NBF-1").outcome?.kind, entry("NBF-1").workspace], ["no-outcome", "w2"]);
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review", "it ended reviewed, and no watch has read its pull requests yet");
});

test("Respond to review resumes the worker, told a person asked it to answer the feedback", async () => {
  const { pool, entry, dir: directory, fakeHerdr, store } = await readyRun(ghFor({}));
  store.set(respond(store.get(), "NBF-1", { now: 300 }));
  fakeHerdr.calls.length = 0;
  await pool.tick();
  const start = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start")), "the herdr call starting the publish run");
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(entry("NBF-1").phase, "running");
  assert.equal(tail[0], `A person asked you to answer the feedback on this ticket's pull requests. Read ${directory}/brief.md and follow it.`);
  assert.deepEqual(tail.slice(tail.indexOf("--resume"), tail.indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"]);
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /A person asked you to answer the current feedback/);
});

test("a publish run that never ends is failed after 30 minutes, so it does not hold its slot and every later Publish for ever", async () => {
  const { pool, status, entry, store, name, publish } = await publishing();
  store.set({ ...store.get(), publish: { ...present(store.get().publish, "the publish record in the queue store"), ...RETRY_SPENT } });
  status.set(name, "idle");
  await pool.tick();
  assert.equal(store.get().publish?.phase, "running", "idle before it ever worked is not an end");
  store.set({ ...store.get(), publish: { ...present(store.get().publish, "the publish record in the queue store"), startedAt: 100 - 30 * 60_000 - 1 } });
  await pool.tick();
  assert.deepEqual([store.get().publish?.phase, store.get().publish?.failure], ["finished", "it did not finish within 30 minutes"]);
  assert.equal(runStatus(entry("NBF-1")), "ready-to-merge");
  assert.ok(publish.workspace);
});

test("a publish run that stops without an outcome, or whose workspace is gone, fails and says so", async () => {
  const stopped = await publishing();
  stopped.status.set(stopped.name, "working");
  await stopped.pool.tick();
  stopped.status.set(stopped.name, "idle");
  await stopped.pool.tick();
  assert.equal(stopped.store.get().publish?.failure, "it stopped without writing an outcome");
  const gone = await publishing();
  gone.store.set({ ...gone.store.get(), publish: { ...present(gone.store.get().publish, "the publish record of the workspace-gone run"), ...RETRY_SPENT } });
  gone.status.delete(gone.name);
  await gone.pool.tick();
  await gone.pool.tick();
  assert.equal(gone.store.get().publish?.failure, "its herdr workspace is gone");
});

test("a drafts-off run's ticket dir carries the ready mark and a brief that opens a ready pull request; a drafts-on run carries neither", async () => {
  await eachCaseAsync(([false, true]), async (drafts) => {
    const made = setup({ max: 1, keys: ["NBF-1"], tickets: { drafts } });
    await made.pool.tick();
    const directory = ticketDirectory(made.settings, "NBF-1");
    const brief = readFileSync(join(directory, "brief.md"), "utf8");
    assert.equal(existsSync(join(directory, "ready-run")), !drafts, `the ready mark with drafts ${drafts}`);
    assert.equal(brief.includes("pr:open create --draft"), drafts, `the draft command with drafts ${drafts}`);
    assert.equal(brief.includes("gh pr create"), false, `no brief sends a worker to gh pr create with drafts ${drafts}`);
    assert.equal(brief.includes("open ONE READY pull request"), !drafts, `the ready step with drafts ${drafts}`);
  });
});

test("with no tickets.publish, Publish starts no run and posts nothing: the request fails saying so, and the runs stay Ready to merge", async () => {
  const gh = ghFor({});
  const context = await readyRun(gh);
  const ready = readRatherReady(context.store.get());
  const queued = pauseQueue(queuePublish(ready, ["NBF-1"], { now: 300 }));
  context.store.set({ ...queued, publish: { ...present(queued.publish, "the publish record of the queued publish"), ...RETRY_SPENT } });
  context.fakeHerdr.calls.length = 0;
  gh.host.calls.length = 0;
  await context.pool.tick();
  const publish = present(context.store.get().publish, "the publish record in the fixture store");
  assert.match(publish.failure ?? "", /tickets\.publish/, "the failure names the setting");
  assert.equal(context.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start")), false, "no publish agent starts");
  const publishBriefPath = join(publishDirectory(context.settings, publish.id), "brief.md");
  assert.equal(existsSync(publishBriefPath), false, "no publish run folder is written");
  assert.deepEqual([gh.host.calls.filter((call) => !/^(holdFromQueue|refreshPull|readPullRecord) /.test(call)), gh.host.reviewRequests, gh.host.armed, gh.host.retargets, gh.host.checksAndClaims.reruns], [[], [], [], [], []], "GitHub is not asked or written to: no call, no review requested, no merge armed, no base moved, no check rerun; the lift of a round's merge hold (HEY-305) is not Publish's");
  assert.equal(runStatus(context.entry("NBF-1")), "ready-to-merge", "the run stays Ready to merge, unpublished");
});
