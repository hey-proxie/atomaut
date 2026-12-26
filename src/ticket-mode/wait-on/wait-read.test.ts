// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every seam is a stub; the one real process is a stub `fleet` script, to prove the timeout cuts a program that outlives it
import { test } from "node:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CiRun } from "../../plugins/contracts/code-host.ts";
import type { Review, ReviewState } from "../../plugins/contracts/code-host.types.ts";
import { fleetJobStatusVia, readWait, readWaits } from "./wait-read.ts";
import { waitKey } from "./wait-types.ts";
import type { WaitSeams, World, ReadFailure, PullSeamAnswer } from "./wait-read.types.ts";
import type { Reading, Wait } from "./index.types.ts";
import assert from "node:assert/strict";

const PULL = "https://github.com/a11ign/agent-org/pull/1872";
const HEAD = "a".repeat(40);

/** A job service status in the shape A11-243's plan gives (state, per-box progress, estimate, results). Pinned as a fixture: A11-243 had not merged when this was written, so these names are the plan's, not the service's. */
const RUNNING_JOB = { id: "fj-123", state: "running", label: "A11-229", progress: { done: 4, total: 6 }, estimatedFinish: "2026-10-25T09:00:00Z", results: null };
const DONE_JOB = { id: "fj-123", state: "done", progress: { done: 6, total: 6 }, results: "/srv/fleet/jobs/fj-123" };
const FAILED_JOB = { id: "fj-123", state: "failed", reason: "box a11y-worker-14 went offline", progress: { done: 2, total: 6 }, results: "/srv/fleet/jobs/fj-123" };

export const run = (over: Partial<CiRun> = {}): CiRun => ({ status: "in_progress", conclusion: null, url: "https://github.com/a11ign/x/actions/runs/9", name: "ci", jobs: { done: 3, total: 5 }, ...over });
const review = (over: Partial<Review>): Review => ({ author: "someone", state: "APPROVED", commit: HEAD, at: 1, ...over });
const reviewState = (reviews: Review[]): ReviewState => ({ head: HEAD, trust: "inside", reviews, settled: true, view: {} });

/**
 * Asserts that a job whose status is `job` reads as unreadable, with a reason that matches `why`.
 * @param job the job's status as the fleet answers it
 * @param why the words the reason must have
 */
async function assertJobUnreadable(job: unknown, why: RegExp): Promise<void> {
  const reading = await readWait(JOB, seamsOf({ job }).seams);
  assert.equal(reading.status, "unreadable");
  assert.match("why" in reading ? reading.why : "", why);
}

/**
 * Seams answering from a world, and counting each call.
 * @param world the answers the seams give: the job, the CI run, the pull request, the reviews and the ticket
 */
/**
 * Returns the value a seam answers with, or throws it when the seam answers with an error.
 * @param value the value the seam answers with, or the error it fails with
 */
const answer = <T>(value: T | Error): T => { if (Error.isError(value)) throw value; return value; };

/**
 * Orders two strings by their UTF-16 code units, as the plain default sort does.
 * @param a the first string
 * @param b the second string
 */
const byText = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

function seamsOf(world: World) {
  const calls: string[] = [];
  const ciRun = world.run === "absent" || world.run === undefined ? null : world.run;
  const seams: WaitSeams = {
    fleetJobStatus: async (id) => { calls.push(`fleet ${id}`); return typeof world.job === "string" ? world.job : JSON.stringify(answer(world.job)); },
    codeHost: {
      ...(world.run === "absent" ? {} : { readCiRun: async (repository: string, runId: number) => { calls.push(`ci ${repository}#${runId}`); return answer(ciRun); } }),
      readPullState: async (url) => { calls.push(`pull ${url}`); return answer(world.pull === undefined ? null : world.pull); },
      readReviewState: async (url) => { calls.push(`review ${url}`); return answer(world.reviews === undefined ? null : world.reviews); },
    },
    source: world.ticket === "absent" ? {} : { stateTypes: async (keys) => { calls.push(`ticket ${keys.join(',')}`); const type = answer(world.ticket === "unknown" ? undefined : world.ticket); return new Map(type === undefined ? [] : keys.map((key) => [key, type])); } },
  };
  return { seams, calls };
}

const JOB: Wait = { kind: "fleetJob", id: "fj-123" };
const CI: Wait = { kind: "ciRun", repository: "a11ign/x", runId: 9 };
const MERGED: Wait = { kind: "pullRequest", url: PULL, until: "merged" };
const REVIEWED: Wait = { kind: "pullRequest", url: PULL, until: "reviewed" };
const TICKET: Wait = { kind: "ticket", key: "A11-243", until: "done" };

const readReviewed = (reviews: Review[]) => readWait(REVIEWED, seamsOf({ pull: "OPEN", reviews: reviewState(reviews) }).seams) as Promise<Extract<Reading, PullSeamAnswer>>;

const via = (output: string): Promise<Reading> => readWait({ kind: "fleetJob", id: "fj-1" }, { ...seamsOf({}).seams, fleetJobStatus: async () => output });

const readWithCodeHost = async (item: Wait, codeHost: Record<string, unknown>) => {
  const reading = await readWait(item, { codeHost } as unknown as WaitSeams);
  return reading.status === "unreadable" ? reading.why : reading.status;
};

test("A11-245: a fleet job that is queued or running is pending with its progress, estimate and no results; done finishes it with the results location", async () => {
  const running = await readWait(JOB, seamsOf({ job: RUNNING_JOB }).seams);
  assert.deepEqual(running, { wait: JOB, status: "pending", job: { state: "running", reason: null, results: null, progress: { done: 4, total: 6 }, estimatedFinish: Date.parse("2026-10-25T09:00:00Z") } });
  { const result = await readWait(JOB, seamsOf({ job: { ...RUNNING_JOB, state: "queued" } }).seams); assert.equal(result.status, "pending"); }
  assert.deepEqual(await readWait(JOB, seamsOf({ job: DONE_JOB }).seams), { wait: JOB, status: "finished", job: { state: "done", reason: null, results: "/srv/fleet/jobs/fj-123", progress: { done: 6, total: 6 }, estimatedFinish: null } });
});

test("A11-245: a fleet job that failed or was cancelled is failed, with its reason or a stated one", async () => {
  const failed = await readWait(JOB, seamsOf({ job: FAILED_JOB }).seams);
  assert.equal(failed.status, "failed");
  assert.equal("job" in failed && failed.job.reason, "box a11y-worker-14 went offline");
  const cancelled = await readWait(JOB, seamsOf({ job: { state: "cancelled" } }).seams);
  assert.equal(cancelled.status, "failed");
  assert.equal("job" in cancelled && cancelled.job.reason, "the job was cancelled");
});

test("A11-245: per-box progress is summed, as a list or by box name, and fields the board does not know are ignored", async () => {
  const read = async (progress: unknown) => { const reading = await readWait(JOB, seamsOf({ job: { state: "running", progress: undefined, boxes: progress, owner: "someone", futureField: [1, 2] } }).seams); return "job" in reading ? reading.job.progress : "unreadable"; };
  assert.deepEqual(await read([{ done: 1, total: 3 }, { done: 2, total: 3 }]), { done: 3, total: 6 });
  assert.deepEqual(await read({ "a11y-worker-14": { done: 1, total: 2 }, "a11y-worker-15": { done: 0, total: 2 } }), { done: 1, total: 4 });
  assert.equal(await read([{ done: 1, total: 3 }, "x"]), null, "a box that is not a count makes the sum unknown, not a smaller sum");
  assert.equal(await read(undefined), null);
});

test("A11-245: a status that is not JSON, has no state or a state the board does not know is unreadable, and says why", async () => {
  for (const [job, why] of [["not json", /not JSON with a state/], [{ progress: { done: 1, total: 2 } }, /not JSON with a state/], [{ state: "paused" }, /state this board does not know: paused/], [[], /not JSON with a state/]] as const) {
    await assertJobUnreadable(job, why);
  }
});

test("A11-245: a fleet read that throws or times out is unreadable with the reason, never a failure", async () => {
  const reading = await readWait(JOB, seamsOf({ job: new Error("fleet job status fj-123 did not answer in 30 s") }).seams);
  assert.deepEqual(reading, { wait: JOB, status: "unreadable", why: "fleet job status fj-123 did not answer in 30 s" });
});

test("A11-245: a CI run that completed with success, skipped or neutral is finished, any other conclusion is failed, and one still going is pending", async () => {
  for (const conclusion of ["success", "skipped", "neutral"]) { const result = await readWait(CI, seamsOf({ run: run({ status: "completed", conclusion }) }).seams); assert.equal(result.status, "finished", conclusion); }
  for (const conclusion of ["failure", "cancelled", "timed_out", "action_required", "startup_failure"]) { const result = await readWait(CI, seamsOf({ run: run({ status: "completed", conclusion }) }).seams); assert.equal(result.status, "failed", conclusion); }
  for (const status of ["queued", "in_progress"] as const) { const result = await readWait(CI, seamsOf({ run: run({ status }) }).seams); assert.equal(result.status, "pending", status); }
});

test("A11-245: a host that answers a run in a shape the contract does not allow is an unreadable item and rejects nothing", async () => {
  const seams = seamsOf({ run: undefined as unknown as null }).seams;
  const broken: WaitSeams = { ...seams, codeHost: { ...seams.codeHost, readCiRun: async () => undefined as unknown as null } };
  const reading = await readWait(CI, broken);
  assert.equal(reading.status, "unreadable");
  const all = await readWaits([CI, JOB], new Map(), { ...broken, fleetJobStatus: async () => JSON.stringify(DONE_JOB) });
  assert.deepEqual(all.map((reading) => reading.status), ["unreadable", "finished"], "one broken item does not take the others with it");
});

test("A11-245: a tracker that never answers is cut at its timeout and the item is unreadable, while the other items are read", async () => {
  const hung: WaitSeams = { ...seamsOf({ job: DONE_JOB }).seams, source: { stateTypes: () => new Promise(() => undefined) }, readTimeoutMs: 50 };
  const started = Date.now();
  const readings = await readWaits([TICKET, JOB], new Map(), hung);
  assert.deepEqual(readings.map((reading) => reading.status), ["unreadable", "finished"]);
  assert.match((readings[0] as ReadFailure).why, /the tracker did not answer about A11-243 in 0.05 s/);
  assert.ok(Date.now() - started < 5_000);
});

test("A11-245: a fleet job that was canceled, spelt either way, is failed", async () => {
  { const result = await readWait(JOB, seamsOf({ job: { state: "canceled" } }).seams); assert.equal(result.status, "failed"); }
});

test("A11-245: a CI run is unreadable when the code host says nothing, throws, or has no CI-run read at all", async () => {
  assert.match((await readWait(CI, seamsOf({ run: null }).seams) as ReadFailure).why, /could not read the run/);
  const erroring = seamsOf({ run: new Error("gh run view failed") }).seams;
  assert.match((await readWait(CI, erroring) as ReadFailure).why, /gh run view failed/);
  const old = await readWait(CI, seamsOf({ run: "absent" }).seams);
  assert.equal(old.status, "unreadable");
  assert.match((old as ReadFailure).why, /older than contract 1\.17/);
});

test("A11-245: a pull request waited on until merged is finished when merged, failed when closed without merging, pending when open", async () => {
  { const result = await readWait(MERGED, seamsOf({ pull: "MERGED" }).seams); assert.equal(result.status, "finished"); }
  { const result = await readWait(MERGED, seamsOf({ pull: "CLOSED" }).seams); assert.equal(result.status, "failed"); }
  { const result = await readWait(MERGED, seamsOf({ pull: "OPEN" }).seams); assert.equal(result.status, "pending"); }
  { const result = await readWait(MERGED, seamsOf({ pull: null }).seams); assert.equal(result.status, "unreadable"); }
  { const result = await readWait(MERGED, seamsOf({ pull: new Error("boom") }).seams); assert.equal(result.status, "unreadable"); }
  const { seams, calls } = seamsOf({ pull: "OPEN" });
  await readWait(MERGED, seams);
  assert.deepEqual(calls, [`pull ${PULL}`], "a merge wait never asks for the reviews");
});

test("A11-245: a pull request waited on until reviewed is finished by an approval or a change request on its current head, and says which", async () => {
  const approved = await readReviewed([review({ state: "APPROVED" })]);
  assert.deepEqual([approved.status, approved.pull.review], ["finished", "APPROVED"]);
  const changes = await readReviewed([review({ state: "CHANGES_REQUESTED" })]);
  assert.deepEqual([changes.status, changes.pull.review], ["finished", "CHANGES_REQUESTED"], "a change request is a finished review and not a failure");
  { const result = await readReviewed([review({ state: "APPROVED", commit: "b".repeat(40) })]); assert.equal(result.status, "pending", "a review of an older head is not a review of this one"); }
  { const result = await readReviewed([review({ state: "COMMENTED" }), review({ state: "DISMISSED" })]); assert.equal(result.status, "pending"); }
  { const result = await readReviewed([]); assert.equal(result.status, "pending"); }
  const latest = await readReviewed([review({ state: "CHANGES_REQUESTED", at: 1 }), review({ state: "APPROVED", at: 2 })]);
  assert.equal(latest.pull.review, "APPROVED", "the newest review on the head stands");
});

test("A11-245: a pull request waited on until reviewed is finished by a merge, failed by a close, and unreadable when the reviewer's gate does not load", async () => {
  { const result = await readWait(REVIEWED, seamsOf({ pull: "MERGED" }).seams); assert.equal(result.status, "finished"); }
  { const result = await readWait(REVIEWED, seamsOf({ pull: "CLOSED" }).seams); assert.equal(result.status, "failed"); }
  const gate = await readWait(REVIEWED, seamsOf({ pull: "OPEN", reviews: new Error("the reviewer's gate does not load") }).seams);
  assert.deepEqual([gate.status, (gate as ReadFailure).why], ["unreadable", "the reviewer's gate does not load"]);
  { const result = await readWait(REVIEWED, seamsOf({ pull: "OPEN", reviews: null }).seams); assert.equal(result.status, "unreadable"); }
});

test("A11-245: a ticket the tracker has completed is finished, canceled is failed, anything else is pending, and a tracker that cannot say is unreadable", async () => {
  { const result = await readWait(TICKET, seamsOf({ ticket: "completed" }).seams); assert.equal(result.status, "finished"); }
  { const result = await readWait(TICKET, seamsOf({ ticket: "canceled" }).seams); assert.equal(result.status, "failed"); }
  { const result = await readWait(TICKET, seamsOf({ ticket: "duplicate" }).seams); assert.equal(result.status, "failed", "a duplicate will never finish either (A11-497)"); }
  for (const type of ["started", "unstarted", "backlog", "triage"]) { const result = await readWait(TICKET, seamsOf({ ticket: type }).seams); assert.equal(result.status, "pending", type); }
  { const result = await readWait(TICKET, seamsOf({ ticket: "unknown" }).seams); assert.equal(result.status, "unreadable"); }
  assert.match((await readWait(TICKET, seamsOf({ ticket: "absent" }).seams) as ReadFailure).why, /cannot say where a ticket stands/);
  const down = seamsOf({ ticket: new Error("Linear is down") }).seams;
  assert.match((await readWait(TICKET, down) as ReadFailure).why, /Linear is down/);
});

test("A11-245: one call is made for each item that has not finished, and none for one that has", async () => {
  const { seams, calls } = seamsOf({ job: RUNNING_JOB, run: run({ status: "completed", conclusion: "success" }), pull: "OPEN", ticket: "started" });
  const waits = [JOB, CI, MERGED, TICKET];
  const first = await readWaits(waits, new Map(), seams);
  assert.deepEqual(first.map((reading) => reading.status), ["pending", "finished", "pending", "pending"]);
  assert.deepEqual(calls.toSorted(byText), [`ci a11ign/x#9`, "fleet fj-123", `pull ${PULL}`, "ticket A11-243"]);
  calls.length = 0;
  const second = await readWaits(waits, new Map(first.map((reading) => [waitKey(reading.wait), reading])), seams);
  assert.deepEqual(calls.toSorted(byText), ["fleet fj-123",`pull ${PULL}`, "ticket A11-243"], "the finished run is not read again");
  assert.deepEqual(second[1], first[1]);
});

test("A11-245: an item that was unreadable is read again, and a failed one is kept", async () => {
  const flaky = seamsOf({ job: new Error("timeout") });
  const first = await readWaits([JOB, CI], new Map(), { ...flaky.seams });
  assert.equal(first[0].status, "unreadable");
  const healed = seamsOf({ job: DONE_JOB, run: run({ status: "completed", conclusion: "failure" }) });
  const second = await readWaits([JOB, CI], new Map(first.map((reading) => [waitKey(reading.wait), reading])), healed.seams);
  assert.deepEqual(second.map((reading) => reading.status), ["finished", "failed"]);
  healed.calls.length = 0;
  await readWaits([JOB, CI], new Map(second.map((reading) => [waitKey(reading.wait), reading])), healed.seams);
  assert.deepEqual(healed.calls, [], "finished and failed readings are kept");
});

test("A11-245: the fleet program is run with no shell, answers what it printed, and is cut when it outlives its timeout", async () => {
  const fleetThat = (body: string, timeoutMs?: number) => {
    const directory = temporaryDirectory("wait-read-");
    const path = join(directory, "fleet");
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
    return fleetJobStatusVia({ timeoutMs, env: { ...process.env, PATH: `${directory}:${process.env.PATH}` } });
  };
  assert.deepEqual(JSON.parse(await fleetThat(String.raw`echo "{\"state\":\"running\",\"args\":\"$*\"}"`)("fj-1")),{ state: "running", args: "job status fj-1 --json" });
  await assert.rejects(fleetThat('echo "no such job" >&2; exit 3')("fj-1"), /^Error: fleet job status fj-1 failed: no such job$/);
  const started = Date.now();
  await assert.rejects(fleetThat("exec sleep 30", 200)("fj-1"), /^Error: fleet job status fj-1 did not answer in 0.2 s$/);
  assert.ok(Date.now() - started < 5_000, "the program that outlives its timeout does not hold the read");
  await assert.rejects(fleetJobStatusVia({ env: { PATH: "" } })("fj-1"), /failed: /, "a box with no fleet program");
  const refusing = fleetThat('echo "ran" > /dev/null');
  for (const id of ["--help", "-h", "a b", ""]) await assert.rejects(refusing(id), /is not a fleet job ID/, `an ID of ${JSON.stringify(id)} is never handed to the program`);
});

test("HEY-187: the client is the host's command: its own arguments come first, and a pnpm banner before the JSON is read past", async () => {
  const directory = temporaryDirectory("wait-read-command-");
  const script = join(directory, "client.sh");
  writeFileSync(script, '#!/bin/sh\necho "> control@0.0.0 fleet"\necho\necho "{\\"state\\":\\"done\\",\\"results\\":\\"/srv/r\\",\\"args\\":\\"$*\\"}"\n');
  chmodSync(script, 0o755);
  const text = await fleetJobStatusVia({ command: [script, "--silent", "run", "fleet", "--"], env: { PATH: "" } })("fj-1");
  const json = text.slice(text.indexOf("{"));
  assert.equal(JSON.parse(json).args,"--silent run fleet -- job status fj-1 --json", "the prefix, then job status <id> --json");
  { const result = await via(text); assert.equal(result.status, "finished", "a banner, a blank line, then the JSON"); }
  { const result = await via('> control@0.0.0 fleet\n> node cli.ts job status fj-1 --json\n\n{\n  "state": "running"\n}\n'); assert.equal(result.status, "pending", "a status over several lines"); }
  { const result = await via("> control@0.0.0 fleet\nno job here"); assert.equal(result.status, "unreadable", "text with no line that starts with { is unreadable"); }
  { const result = await via('> banner\n{"state": '); assert.equal(result.status, "unreadable", "a cut-off status is unreadable"); }
  { const result = await via('> banner\n{"nostate":1}'); assert.equal(result.status, "unreadable", "JSON with no state is unreadable"); }
  await assert.rejects(fleetJobStatusVia({ command: ["/nonexistent/client"] })("fj-1"), /failed: spawn \/nonexistent\/client ENOENT/, "a command that cannot start says why");
});

test("A11-275: an ask for the person's session is pending until the board holds its result, and then finished with it", async () => {
  const ask = "run `atomaut update` on the Mac";
  const wait: Wait = { kind: "session", ask };
  const asked: string[] = [];
  const answers = new Map<string, string>();
  const { seams } = seamsOf({});
  const withAnswers: WaitSeams = { ...seams, sessionResult: (text) => { asked.push(text); return answers.get(text) ?? null; } };
  assert.deepEqual(await readWait(wait, withAnswers), { wait, status: "pending", result: null });
  answers.set(ask, "installed 0.312.0");
  assert.deepEqual(await readWait(wait, withAnswers), { wait, status: "finished", result: "installed 0.312.0" });
  assert.deepEqual(asked, [ask, ask]);
});

test("A11-275: an ask the board cannot look up, or whose record throws, is unreadable and never a verdict", async () => {
  const wait: Wait = { kind: "session", ask: "a" };
  const { seams } = seamsOf({});
  const none = await readWait(wait, seams);
  assert.deepEqual([none.status, "why" in none && none.why], ["unreadable", "the board keeps no answers from the person's session here"]);
  const broken = await readWait(wait, { ...seams, sessionResult: () => { throw new Error("session-answers.json is not a record of the session's answers"); } });
  assert.deepEqual([broken.status, "why" in broken && broken.why], ["unreadable", "session-answers.json is not a record of the session's answers"]);
});

test("A11-275: a finished ask is not read again, and a pending one is read on every pass", async () => {
  const wait: Wait = { kind: "session", ask: "a" };
  let result: string | null = null;
  let reads = 0;
  const { seams } = seamsOf({});
  const counting: WaitSeams = { ...seams, sessionResult: () => { reads += 1; return result; } };
  const first = await readWaits([wait], new Map(), counting);
  assert.equal(first[0].status, "pending");
  result = "ok";
  const second = await readWaits([wait], new Map(first.map((reading) => [waitKey(reading.wait), reading])), counting);
  assert.equal(second[0].status, "finished");
  await readWaits([wait], new Map(second.map((reading) => [waitKey(reading.wait), reading])), counting);
  assert.equal(reads, 2, "the finished reading is kept");
});

test("A11-275: an ask is remembered by its words, so a repeat of the same ask is the same item and another ask is not", () => {
  assert.equal(waitKey({ kind: "session", ask: "run it" }), "session:run it");
  assert.notEqual(waitKey({ kind: "session", ask: "run it" }), waitKey({ kind: "session", ask: "run it again" }));
});

test("HEY-248: a lease reading names the leases that hold the wait, and ignores the queue and fields it does not know", async () => {
  const listing = JSON.stringify({ at: "x", queue: [{ who: "else" }], leases: [{ id: "1", holder: "fleet-jobs:fj-9", kind: "capture", label: "A11-794", boxes: ["a", "b"], extra: true }, { id: "2", holder: "h2", kind: "read", label: "A11-1", boxes: 3 }] });
  const seams = { ...seamsOf({}).seams, fleetLeases: async () => `banner\n${listing}` };
  const lease: Wait = { kind: "fleetLease", name: "A11-794" };
  assert.deepEqual(await readWait(lease, seams), { wait: lease, status: "pending", held: [{ holder: "fleet-jobs:fj-9", kind: "capture", label: "A11-794", boxes: 2 }] });
  { const result = await readWait({ kind: "fleetLease", name: "fleet-jobs:fj-9" }, seams); assert.equal(result.status, "pending"); }
  { const result = await readWait({ kind: "fleetLease", name: "A11" }, seams); assert.equal(result.status, "finished"); }
  { const result = await readWait({ kind: "fleetFree" }, seams); assert.equal(result.status, "pending"); }
  { const result = await readWait({ kind: "fleetFree" }, { ...seams, fleetLeases: async () => JSON.stringify({ leases: [{ holder: "h", kind: "read", label: "x" }] }) }); assert.equal(result.status, "finished"); }
});

test("HEY-248: a listing that cannot be trusted, or no client at all, is unreadable and never ended", async () => {
  const lease: Wait = { kind: "fleetLease", name: "A11-794" };
  for (const text of ["", "[]", "{}", "{\"leases\":{}}", "{\"leases\":[{\"holder\":\"h\",\"kind\":\"capture\"}]}", "{\"leases\":[null]}"]) {
    { const result = await readWait(lease, { ...seamsOf({}).seams, fleetLeases: async () => text }); assert.equal(result.status, "unreadable", text); }
  }
  { const result = await readWait(lease, { ...seamsOf({}).seams, fleetLeases: async () => { throw new Error("boom"); } }); assert.equal(result.status, "unreadable"); }
  assert.deepEqual(await readWait(lease, seamsOf({}).seams), { wait: lease, status: "unreadable", why: "the board has no client to list fleet leases here" });
});

test("HEY-264: a job or artifact wait with a code host of 4.13 is unreadable, and a failed artifact read is never a missing artifact", async () => {
  const old: CiRun = { status: "completed", conclusion: "success", url: "u", name: "ci", jobs: null };
  const wait = { kind: "ciRun", repository: "o/r", runId: 9 } as const;
  const older = /older than contract 4\.14/;
  assert.match(await readWithCodeHost({ ...wait, job: "b" }, { readCiRun: async () => old }), older);
  assert.match(await readWithCodeHost({ ...wait, artifact: "k" }, { readCiRun: async () => ({ ...old, startedAt: "2026-12-22T13:00:00Z" }) }), older);
  const now = { ...old, attempt: 1, startedAt: "2026-12-22T13:00:00Z" };
  assert.equal(await readWithCodeHost({ ...wait, artifact: "k" }, { readCiRun: async () => now, readRunArtifacts: async () => null }), "the code host could not read the run's artifacts");
});

test("HEY-264: the run is read before its artifacts", async () => {
  const calls: string[] = [];
  const codeHost = {
    readCiRun: async () => { calls.push("run"); return { status: "queued", conclusion: null, url: "u", name: "ci", jobs: null, startedAt: "2026-12-22T13:00:00Z" }; },
    readRunArtifacts: async () => { calls.push("artifacts"); return []; },
  };
  await readWait({ kind: "ciRun", repository: "o/r", runId: 9, artifact: "k" }, { codeHost } as unknown as WaitSeams);
  assert.deepEqual(calls, ["run", "artifacts"]);
});
