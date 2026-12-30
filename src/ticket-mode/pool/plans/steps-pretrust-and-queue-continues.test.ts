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
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { promptNote } from "../../board-view/run-reason.ts";
import { ADD_DIR, ADD_DIR_TRUST } from "../../pane-screen/safety-prompt-fixture.ts";
import { queueOnChoice } from "../../queue/person-actions/queue-rechoose.ts";
import { type Outcome, replace } from "../../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate, type ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { writerFolder } from "../../ticket-source/ticket-paths.ts";
import { loadUpkeep, saveUpkeep } from "../../tracker-upkeep/state.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { finishedOn, STEP_1_PR, STEP_2_PR, stepsTracker } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { publishing } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { idleTeardown, REVIEWING } from "../fixtures/pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { agentIs, blockedOn, setup, startedRun } from "../fixtures/run-setup-fixture.test.support.ts";
import type { AsyncAct, World } from "../fixtures/run-setup-fixture.types.ts";
import { source, ticket } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { keysSent, promptsSent } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { SWEPT_REPO, sweptPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { leaveOutcome, WRITER, writerSettled, writing } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { filingTracker } from "../fixtures/tracker-and-writer-fixture/board-trackers.test.support.ts";
import { BLOCK, replyAt, TWO_PART_TICKET } from "../fixtures/tracker-and-writer-fixture/review-records.test.support.ts";
import { rereviewer, sweptClock } from "../fixtures/tracker-and-writer-fixture/reviewer-ports.test.support.ts";
import { publishFolder, ticketDirectory, ticketFolder } from "../pool.ts";
import type { ChecksState, Restore, SaidRun, TrustedRun } from "./steps-pretrust-and-queue-continues.types.ts";

/** A re-review of the same partial pull request carries the step too: `step` is what the first review was briefed with. */
const rereviewedWithStep = async (step: ReviewBrief["step"] | undefined) => {
  const again = rereviewer();
  const blocked = await sweptWithPlan(again.port, { 1: feedbackPull({ body: PARTIAL_BODY, reviews: [BLOCK()], comments: [replyAt("worker-bot", 20)] }) }, STEPPED_PLAN);
  await blocked.pool.reviewNewHeads();
  assert.equal(again.starts.length, 1);
  assert.deepEqual([again.starts[0].brief?.rereview?.replies.length, again.starts[0].brief?.step?.step, again.starts[0].brief?.step?.section === step?.section], [1, 3, true], "a re-review is briefed with the step as well");
};


const STEPPED_PLAN = [
  "# The plan", "", "### Step 2 of 3: Identity", "", "Move the wrapper.", "", "- `nbl-ui-netbox:host/gh`", "",
  "### Step 3 of 3: Reviews, checks and the verdict door", "", "Move the reviewer's GitHub calls into the plugin.", "", "- `nbl-ui-netbox:plugins/github/`", "",
  "## Paths", "", "- `nbl-ui-netbox:host/gh`", "- `nbl-ui-netbox:plugins/github/`", "",
].join("\n");
const PLAN_ROWS = [
  "### The steps", "", "| Step | Moves | Leaves true |", "| --- | --- | --- |", "| 1. The plugin | `plugins/github` created | The plugin passes |", "| 3. Reviews, checks and the verdict door | The reviewer's calls | The atomic reviewer still starts |", "",
  "## Paths", "", "- `nbl-ui-netbox:src/`", "",
].join("\n");

/**
 * A swept pool whose run NBF-1 holds `sweptPr` and `description`, with `plan` downloaded into its ticket folder as the pool downloads a plan (a file named like an attached one).
 * @param port the reviewer port the run's reviewers start through
 * @param pulls the pull requests the code host holds, by number
 * @param plan the plan's text, or null for none
 */
async function sweptWithPlan(port: ReviewerPort, pulls: Record<number, unknown>, plan: string | null) {
  await loadReviewerGate();
  sweptClock.ms = 25 * 60_000;
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: { ...REVIEWING, plan: String.raw`-plan-[^/]*\.md$` }, gh: ghFor(pulls), reviewerPort: port, now: () => sweptClock.ms });
  const queue = context.store.get();
  context.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", ticket: { ...queue.entries[0].ticket, description: TWO_PART_TICKET }, outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: sweptPr }] } as Outcome }] });
  if (plan !== null) writePlanFile(context, plan);
  return context;
}

function writePlanFile(context: ReturnType<typeof setup>, plan: string) {
  const directory = join(ticketDirectory(context.settings, "NBF-1"), "paths");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "attachment-2-NBF-1-plan-x.md"), plan);
}
const PARTIAL_BODY = "Refs NBF-1\n\nPartial: step 3 of 3: reviews, checks and the verdict door. Steps 1 and 2 are merged.\n";

test("A11-175: a pull request whose body says Partial: step 3 of 3 is briefed with step 3's section of the plan, and a re-review of it carries the same step", async () => {
  const { port, starts } = rereviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ body: PARTIAL_BODY }) };
  const context = await sweptWithPlan(port, pulls, STEPPED_PLAN);
  await context.pool.reviewNewHeads();
  assert.equal(starts.length, 1);
  const step = starts[0].brief?.step;
  assert.deepEqual([step?.step, step?.of], [3, 3]);
  assert.ok(step?.section?.startsWith("### Step 3 of 3: Reviews, checks and the verdict door") && step.section.includes("Move the reviewer's GitHub calls") && !step.section.includes("Step 2") && !step.section.includes("## Paths"), step?.section ?? "");
  assert.ok(starts[0].brief?.doneWhen?.startsWith("## Done-when"), "and the ticket's Done-when is still given, for the prompt to head as the last step's");
  await rereviewedWithStep(step);
});

test("A11-175: a step the plan numbers as a table row is quoted with its header, and a step with no section in the plan, no plan file, or no run is briefed with none", async () => {
  const rows = rereviewer();
  const withRows = await sweptWithPlan(rows.port, { 1: feedbackPull({ body: PARTIAL_BODY }) }, PLAN_ROWS);
  await withRows.pool.reviewNewHeads();
  assert.equal(rows.starts[0].brief?.step?.section, "| Step | Moves | Leaves true |\n| --- | --- | --- |\n| 3. Reviews, checks and the verdict door | The reviewer's calls | The atomic reviewer still starts |");
  const missing = rereviewer();
  const noStep = await sweptWithPlan(missing.port, { 1: feedbackPull({ body: "Refs NBF-1\n\nPartial: step 2 of 3: identity.\n" }) }, PLAN_ROWS);
  await noStep.pool.reviewNewHeads();
  assert.deepEqual(missing.starts[0].brief?.step, { step: 2, of: 3, section: null }, "the plan has no row for step 2");
  const noFile = rereviewer();
  const unplanned = await sweptWithPlan(noFile.port, { 1: feedbackPull({ body: PARTIAL_BODY }) }, null);
  await unplanned.pool.reviewNewHeads();
  assert.deepEqual(noFile.starts[0].brief?.step, { step: 3, of: 3, section: null }, "no plan file is downloaded for the run");
  const orphan = rereviewer();
  await loadReviewerGate();
  const none = setup({ max: 1, keys: [], tickets: { ...REVIEWING, plan: String.raw`-plan-[^/]*\.md$` }, gh: ghFor({ 1: feedbackPull({ body: PARTIAL_BODY }) }), reviewerPort: orphan.port });
  await none.pool.reviewNewHeads();
  assert.deepEqual(orphan.starts[0].brief, { doneWhen: null, step: { step: 3, of: 3, section: null } }, "a pull request no run holds still names its step, with no section and no Done-when");
});

test("A11-175: a pull request without a Partial: step in its body is briefed as it always was: no step in the brief", async () => {
  const cases = [[undefined, ["doneWhen", "authorModels"]], ["Closes NBF-1\n\nThe whole ticket.", ["doneWhen", "authorModels"]], ["Refs NBF-1\n\nPartial: the settings page\n", ["doneWhen", "closing", "authorModels"]]] as const;
  await eachCaseAsync((cases), async ([body, keys]) => {
    const { port, starts } = rereviewer();
    const context = await sweptWithPlan(port, { 1: feedbackPull(body === undefined ? {} : { body }) }, STEPPED_PLAN);
    await context.pool.reviewNewHeads();
    assert.equal(starts.length, 1);
    assert.deepEqual(Object.keys(starts[0].brief ?? {}), keys, String(body));
  });
});

test("A11-175: the fresh reviewer for an unposted verdict is told the step of the pull request too", async () => {
  const briefs: (ReviewBrief | undefined)[] = [];
  const port: ReviewerPort = { start: async (_ref, brief) => { briefs.push(brief); return { label: "reviewer-7" }; }, live: async () => false, ...idleTeardown, settled: async () => "ended", verdictFileOf: () => null, repostVerdict: async () => ({ posted: true }), reprompt: async () => ({ prompted: true }) };
  const context = await sweptWithPlan(port, { 1: feedbackPull({ body: PARTIAL_BODY }) }, STEPPED_PLAN);
  await context.pool.reviewNewHeads();
  await context.pool.reviewNewHeads();
  assert.equal(briefs.length, 2, "a reviewer that ended without a verdict is replaced once");
  assert.equal(briefs[1]?.step?.step, 3);
  assert.ok(briefs[1]?.step?.section?.includes("Move the reviewer's GitHub calls"));
});

test("A11-175: a queued run's plan is read with the paths of each step section, and a step the plan lists none for records none", async () => {
  const source175: TicketSource = { ...source, download: async (ticket, directory) => {
    const file = join(directory, `${ticket.key}-plan-x.md`);
    writeFileSync(file, ticket.key === "NBF-2" ? STEPPED_PLAN : "## Paths\n- `nbl-ui-netbox:src/a.ts`\n");
    return [file];
  } };
  const context = setup({ max: 1, keys: ["NBF-1", "NBF-2", "NBF-3"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, source: source175 });
  await context.pool.tick();
  assert.deepEqual(context.entry("NBF-2").paths, ["nbl-ui-netbox:host/gh", "nbl-ui-netbox:plugins/github/"], "## Paths is still the whole plan's, which pr:open reads");
  assert.deepEqual(context.entry("NBF-2").stepPaths, { "2": ["nbl-ui-netbox:host/gh"], "3": ["nbl-ui-netbox:plugins/github/"] });
  assert.equal(context.entry("NBF-3").stepPaths, undefined, "a plan with no step sections records none");
});


/**
 * A world whose pull request 1 the code host holds with the verdict of its checks: `settled` is what the plugin worked out from GitHub's rollup and its required checks (the plugin's own
 * tests, `plugins/github/code-host/code-host.test.ts`, and the judge's, `work-gate/pr-orders.test.ts`, hold that reading), and `unrequiredRed` names the red check that holds nothing. What this file
 * holds is what the board does with that verdict.
 */
function checksWorld({ settled, unrequiredRed }: ChecksState) {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(SWEPT_REPO, 1, { head: "h1", settled, ...(unrequiredRed !== undefined && { unrequiredRed }) });
  const codeHost: CodeHost = { ...host, openPullUrlsOf: async (repository) => (repository === SWEPT_REPO ? [sweptPr] : []) };
  return { world: { codeHost, host } as World };
}

test("A11-175: a pull request whose only red check is not required gets its reviewer", async () => {
  await loadReviewerGate();
  const { port, starts } = rereviewer();
  const { world } = checksWorld({ settled: true, unrequiredRed: ["checks (cross-repo)"] });
  const context = setup({ max: 1, keys: [], tickets: REVIEWING, gh: world, reviewerPort: port });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map(({ ref }) => ref), [{ pr: sweptPr, head: "h1" }], "lab#144: every required check is green, so the reviewer starts");
  assert.equal(context.pool.pullReviews()[sweptPr], "reviewing");
  assert.ok(world.host.calls.includes(`readReviewState ${sweptPr}`), "the code host is asked whether the head has settled");
});

test("A11-175: a pull request whose checks have not settled (a required one red or running, or the required ones unreadable) is not started, and the board says it is waiting for checks", async () => {
  await loadReviewerGate();
  const { port, starts } = rereviewer();
  const context = setup({ max: 1, keys: [], tickets: REVIEWING, gh: checksWorld({ settled: false }).world, reviewerPort: port });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts, []);
  assert.equal(context.pool.pullReviews()[sweptPr], "waiting for checks at h1");
});

const agentStarts = (calls: string[][]) => calls.flatMap((arguments_, at) => (arguments_.includes("agent") && arguments_.includes("start") ? [at] : []));

/**
 * The one pre-trust of a run that started, which came before herdr's `agent start` of it, and the `--add-dir` that start named.
 * Every start pre-trusts its folders in Claude Code's config before herdr starts Claude, so `--add-dir` raises no trust dialog; one that shows anyway is named on the card.
 * @param given the pre-trusts and the herdr calls the run made
 * @param given.trusted the pre-trusts written, in order, with the time each was written
 * @param given.fakeHerdr the herdr calls the run made
 */
function trustedBeforeStart({ trusted, fakeHerdr }: TrustedRun) {
  assert.equal(trusted.length, 1, "one pre-trust for the one start");
  const [{ dirs, at }] = trusted;
  const start = agentStarts(fakeHerdr.calls).find((index) => index >= at);
  assert.ok(start !== undefined && agentStarts(fakeHerdr.calls.slice(0, at)).length === 0, "the pre-trust comes before herdr starts Claude");
  const arguments_ = fakeHerdr.calls[start];
  return { dirs, addDir: arguments_[arguments_.indexOf("--add-dir") + 1] };
}

test("A11-468: a ticket run pre-trusts its folder and its ticket directory, the one --add-dir names, before Claude starts", async () => {
  const made = await startedRun();
  const { dirs, addDir } = trustedBeforeStart(made);
  assert.deepEqual(dirs, [ticketFolder(made.settings, "NBF-1"), made.dir]);
  assert.equal(addDir, made.dir);
});

test("A11-468: a new-ticket run pre-trusts its folder and its directory before Claude starts", async () => {
  const fixture = writing();
  await fixture.pool.tick();
  const { dirs, addDir } = trustedBeforeStart(fixture);
  assert.deepEqual(dirs, [writerFolder(fixture.settings, "w1"), fixture.dir]);
  assert.equal(addDir, fixture.dir);
});

test("A11-468: a publish run pre-trusts its folder and its directory before Claude starts", async () => {
  const { trusted, fakeHerdr, pdir, settings } = await publishing();
  const own = trusted.filter(({ dirs }) => dirs.includes(pdir));
  assert.deepEqual(own.map(({ dirs }) => dirs), [[publishFolder(settings), pdir]]);
  const start = present(agentStarts(fakeHerdr.calls).find((index) => index >= own[0].at), "the first agent start after the trust entry");
  assert.equal(fakeHerdr.calls[start][fakeHerdr.calls[start].indexOf("--add-dir") + 1], pdir);
});

/** What `run` resolves to, and the lines the board wrote to stderr while it ran. */
async function saidWhile<T>(run: AsyncAct<T>): Promise<SaidRun<T>> {
  const said: string[] = [];
  const restore = stderrInto(said);
  try {
    return { value: await run(), said };
  } finally {
    restore();
  }
}

/** Send what the process writes to stderr into `said`, and give back the function that stops it. */
function stderrInto(said: string[]): Restore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { said.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

const refusesTrust = (directories: readonly string[]) => { throw new Error(`Claude Code's config does not trust ${directories[1]}: /home/x/.claude.json lost its trust records after a first write and a second`); };

test("A11-468, A11-511: a pre-trust that fails is said, and Claude is not started: no workspace is opened, and the run's reason names the folder", async () => {
  const { value: made, said } = await saidWhile(() => startedRun({ tickets: {}, trustDirs: refusesTrust }));
  assert.equal(agentStarts(made.fakeHerdr.calls).length, 0, "Claude is not started");
  assert.deepEqual(made.fakeHerdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("create")), [], "no workspace is opened");
  assert.notEqual(made.entry("NBF-1").phase, "running");
  const refused = `Claude was not started: Claude Code's config does not trust ${made.dir}: /home/x/.claude.json lost its trust records after a first write and a second (A11-511)`;
  assert.ok(said.some((line) => line.includes(`NBF-1: ${refused}`)), said.join("\n"));
  assert.ok(JSON.stringify(made.entry("NBF-1")).includes(refused), JSON.stringify(made.entry("NBF-1")));
});

test("A11-468: a run whose pane shows the add-dir trust dialog is sent no key and no message, and its card names the dialog and the directory", async () => {
  const { pool, entry, fakeHerdr } = await blockedOn(ADD_DIR_TRUST);
  await pool.tick();
  assert.deepEqual([keysSent(fakeHerdr.calls), promptsSent(fakeHerdr.calls)], [[], []], "trusting a directory is a person's call");
  const sentence = `Claude Code is asking to trust ${ADD_DIR}: answer it in the terminal`;
  assert.deepEqual([entry("NBF-1").waiting, entry("NBF-1").prompt], [true, sentence]);
  assert.equal(promptNote(entry("NBF-1")), `Off the escalation list: Waiting on a person: ${sentence}`);
});

test("A11-511: a run whose pane shows the add-dir trust dialog for its own directory is named a pretrust defect, sent no key, and logged once over two passes", async () => {
  const { value: made, said } = await saidWhile(async () => {
    const blocked = await blockedOn("");
    blocked.screen.text = ADD_DIR_TRUST.replace(ADD_DIR, () => ticketDirectory(blocked.settings, "NBF-1"));
    await blocked.pool.tick();
    await blocked.pool.tick();
    return blocked;
  });
  const directory = ticketDirectory(made.settings, "NBF-1");
  assert.deepEqual([keysSent(made.fakeHerdr.calls), promptsSent(made.fakeHerdr.calls)], [[], []], "trusting a directory stays a person's call");
  const sentence = `Claude Code is asking to trust ${directory}, a folder the board made and pre-trusted: a defect of the board's pre-trust (A11-511); answer it in the terminal`;
  assert.deepEqual([made.entry("NBF-1").waiting, made.entry("NBF-1").prompt], [true, sentence]);
  const defects = said.filter((line) => line.includes("pretrust defect (A11-511)"));
  assert.equal(defects.length, 1, said.join(""));
  assert.ok(defects[0].includes(`NBF-1: pretrust defect (A11-511): Claude Code asked to trust ${directory}, a folder the board made`), defects[0]);
});

const STEP_1_ONLY = [{ step: 1, of: 5, prs: ["https://github.com/netboxlabs/nbl-ui-platform-libs/pull/800"] }];
const PARTIAL_RUN = { kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }] };

/**
 * A person's Queue of NBF-1, which `made` holds finished, on the choice it has: what `/api/queue` does with `keepExisting`. Returns what the queue answers for the key.
 */
function queueAgain(made: Awaited<ReturnType<typeof finishedOn>>) {
  const { store, entry } = made;
  const { model, effort } = entry("NBF-1");
  const queued = queueOnChoice(store.get(), { tickets: [ticket("NBF-1")], choice: { model, effort }, now: Date.now(), planFirst: null, keepExisting: true });
  store.set(queued.queue);
  return queued.choices[0];
}

/** NBF-1 ends on a partial pull request that says `partial`, with `record` as the steps merged before it, and the sweep reads the merge once: the entry it leaves. */
async function sweptOnce(partial: string, record: typeof STEP_1_ONLY | []) {
  const { tracker, source } = stepsTracker();
  const { pool, entry, store } = await finishedOn({ ...PARTIAL_RUN, partial }, source);
  if (record.length > 0) store.set(replace(store.get(), "NBF-1", (each) => ({ ...each, steps: record })));
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  await pool.refreshTracker();
  return entry("NBF-1");
}

test("HEY-225: a partial run that merges and says which steps remain is queued for the next one within one sweep", async () => {
  const named = await sweptOnce("step 2 of 5 done; steps 3-5 remain", STEP_1_ONLY);
  const ranged = await sweptOnce("steps 3-5 remain", STEP_1_ONLY);
  const unrecorded = await sweptOnce("steps 3-5 remain", []);
  assert.deepEqual([named.phase, ranged.phase, unrecorded.phase], ["queued", "queued", "queued"]);
  assert.deepEqual([named.steps?.at(-1), ranged.steps?.at(-1), unrecorded.steps?.at(-1)], [{ step: 2, of: 5, prs: [STEP_1_PR] }, { step: 2, of: 5, prs: [STEP_1_PR] }, { step: 2, of: 5, prs: [STEP_1_PR] }]);
});

test("HEY-225: Queue continues a run whose integration-completed ticket could not be put back, and the ticket leaves Done as the run starts", async () => {
  const { tracker, source } = stepsTracker();
  assert.ok(hasFeatures(source, "undoAutomaticCompletion"));
  let isRefusing = true;
  const flaky: TicketSource = { ...source, undoAutomaticCompletion: async (key, comment) => { if (isRefusing) throw new Error("the tracker refused"); return source.undoAutomaticCompletion(key, comment); } };
  const made = await finishedOn({ ...PARTIAL_RUN, partial: "step 1 of 3" }, flaky);
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  tracker.completeAs("NBF-1", "integration");
  await made.pool.refreshTracker();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").trackerState], ["finished", "completed"], "the sweep left it finished, read Completed");
  isRefusing = false;
  assert.equal(queueAgain(made).outcome, "next-step");
  assert.equal(made.entry("NBF-1").phase, "queued");
  await made.pool.tick();
  assert.equal(tracker.ticketOf("NBF-1")?.status, "Backlog", "the ticket is out of Done");
});

test("HEY-225: Queue continues a run whose merged bodies the sweep never read, because the tracker links another open pull request", async () => {
  const { tracker, source } = stepsTracker();
  const made = await finishedOn({ ...PARTIAL_RUN, partial: "step 1 of 3" }, source);
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  tracker.linkPull("NBF-1", STEP_2_PR, "open");
  await made.pool.refreshTracker();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").declared], ["finished", undefined], "the sweep waits on the other pull request");
  assert.equal(queueAgain(made).outcome, "next-step");
  assert.deepEqual(made.entry("NBF-1").steps?.at(-1), { step: 1, of: 3, prs: [STEP_1_PR] });
});

test("HEY-225: Queue continues a run whose words name no step, with what merged and what remains in its brief", async () => {
  const { tracker, source } = stepsTracker();
  const made = await finishedOn({ ...PARTIAL_RUN, partial: "the settings page" }, source);
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-1").phase, "finished", "the sweep leaves it to a person");
  assert.equal(queueAgain(made).outcome, "next-step");
  const queued = made.entry("NBF-1");
  assert.deepEqual([queued.phase, queued.steps, queued.continues], ["queued", [], { prs: [STEP_1_PR], remains: "the settings page" }], "no step is invented");
  await made.pool.tick();
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-1"), "brief.md"), "utf8");
  assert.match(brief, /## What already merged/);
  assert.ok(brief.includes(`- ${STEP_1_PR}`) && brief.includes("What remains, as the last run declared: the settings page."), "its brief names the merged pull request and what remains");
});

test("HEY-293: a ticket the board files from a writer run is added to the tracker's recorded count at once", async () => {
  const fixture = writing({ request: { id: "f293" }, tickets: WRITER, tracker: filingTracker() });
  saveUpkeep(fixture.settings.stateDir, { countedAt: 0, active: 200, limit: 250, archivedAt: null });
  await fixture.pool.tick();
  leaveOutcome(fixture.dir, { kind: "tickets", tickets: [{ ref: "a", title: "A", description: "B", priority: "low" }] });
  await agentIs(fixture, fixture.name, "working");
  await agentIs(fixture, fixture.name, "idle");
  await writerSettled();
  assert.equal(loadUpkeep(fixture.settings.stateDir).active, 201);
});

test("HEY-318: no tick starts a run whose start is held, and one does once it is released", async () => {
  const held = setup({ max: 1, keys: ["NBF-1"] });
  const release = held.pool.holdStart("NBF-1");
  await held.pool.tick();
  assert.equal(held.entry("NBF-1").phase, "queued");
  release();
  await held.pool.tick();
  assert.equal(held.entry("NBF-1").phase, "running");
});
