// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the fake code host answers each read and update; the board's fix record is a file in a temporary directory, and the queue is in memory
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { answerChecks } from "../pool-checks/pool-checks.ts";
import type { ForeignReds } from "../pool-checks/pool-foreign-checks.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { saveState } from "../dependency-updates/filed.ts";
import type { Entry as DependencyEntry } from "../dependency-updates/filed.types.ts";
import { fixReadsOf } from "./fix-owners.ts";
import { fixRequests } from "./fix-request.ts";
import type { HoldOptions, QueueBox, WorldOptions } from "./held-checks.types.ts";
import { currentFix, fixKey } from "./fix-record.ts";

const REPO = "a11ign/agent-org";
const FIRST_URL = `https://github.com/${REPO}/pull/1800`;
const SECOND_URL = `https://github.com/${REPO}/pull/1801`;
const HEAD = "1a2b3c4d".padEnd(40, "0");
const NEW_HEAD = "9f8e7d6c".padEnd(40, "0");
const CHECK = "checks (unit)";
const KEY = fixKey(REPO, CHECK);
const job = (id: number) => `https://github.com/${REPO}/actions/runs/${id * 10}/job/${id}`;
const stamped = (lines: string[]) => lines.map((line) => `2026-10-20T10:00:00.1234567Z ${line}`).join("\n");
const ERROR_LINES = ["not ok 3 - migrate-host collects no tests", "AssertionError: expected 1 to equal 0"];
const LOG = stamped(ERROR_LINES);

/**
 * A pull request's feedback at `head`, failing `names`, each with its job's page.
 * @param names the checks the pull request fails
 * @param over the fields that replace the defaults
 */
const feedback = (names: readonly string[], over: Partial<PullFeedback> = {}): PullFeedback => ({
  state: "open", feedbackAt: null, authors: [], failing: names, failures: names.map((name, i) => ({ name, detailsUrl: job(i + 1) })), failedAt: null, conflicting: false,
  mergeable: true, head: HEAD, approvedAtHead: false, base: "main", files: ["src/ticket-mode/pool/pool.ts"], filesComplete: true, ...over,
});
/** The pull request of the toolchain repository with `number`. */
const toolchain = (number: number) => `https://github.com/a11ign/toolchain/pull/${number}`;
/** Whether the pull request of the fix `ticket` merged: only A11-600's does. */
const isMerged = (ticket: string) => ticket === "A11-600";
/** The checks the code host reports red on the default branch of the toolchain repository: only `gate`, none passing. */
const elsewhere: ForeignReds = async () => ({ names: new Set(["gate"]), onMain: new Set(), mainPassing: new Set(), mainPending: new Set(), mainBranch: "main" });
/**
 * A finished run of `key` with one open pull request at `url`, whose plan's paths are agent-org's `src/ticket-mode/`.
 * @param key the ticket key of the run
 * @param url the pull request the run holds
 * @param over the fields that replace the run's defaults
 */
const run = (key: string, url: string, over: Partial<Entry> = {}) =>
  ({ ticket: { key }, paths: ["atomaut:src/ticket-mode/"], phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url }] }, pullStates: { [url]: "open" }, ...over }) as unknown as Entry;
/**
 * The fix ticket's own run, finished with its pull request in `state`.
 * @param state whether its pull request is still open or merged
 */
const fixRun = (state: "open" | "merged") => {
  const url = `https://github.com/${REPO}/pull/1900`;
  return { ...run("A11-600", url), outcome: { kind: state === "merged" ? "ready-pr" : "needs-human", reason: "r", prs: [{ repo: "agent-org", url }] }, pullStates: { [url]: state } } as unknown as Entry;
};
/** `names` red on the default branch, which reports no passing check and none running (a repository with no CI on main reads the same for the checks it does not run). */
const redOn = (names: readonly string[]): ForeignReds => async () => ({ names: new Set(names), onMain: new Set(names), mainPassing: new Set(), mainPending: new Set(), mainBranch: "main" });

async function assertNamesFix(made: ReturnType<typeof world>, entry: Entry, url: string): Promise<void> {
  const answer = await hold(made, { entry, url });
  const named = answer.checkHeads?.[url];
  assert.equal(named?.note, `${CHECK} is red on main / not this run's; owned by A11-600`, `${url}'s card names the fix ticket`);
  assert.deepEqual(named?.fixes, { [CHECK]: "A11-600" });
}

/**
 * The watch's answer for one held pull request, recorded on its run as the watch records it.
 * @param made the board and pool context the answer is read through
 * @param watch the held pull request and what is read of it
 * @param watch.entry the run that holds the pull request
 * @param watch.url the held pull request
 * @param watch.read the pull request's feedback as the code host reports it
 * @param watch.reds which checks are red on the default branch
 */
async function hold(made: ReturnType<typeof world>, { entry, url, read = feedback([CHECK]), reds = redOn([CHECK]) }: HoldOptions): Promise<Entry> {
  const answer = await answerChecks(made.ctx, entry, { open: [{ url, read }], foreign: reds });
  return { ...entry, checkHeads: answer.withoutRound } as Entry;
}

/**
 * A pool context over the fake code host, the queue `queue` holds, and the fix record at a temporary path; `fixes: false` is a machine whose `tickets.fixRedMain` is off.
 * @param options the switches and the starting records of the machine
 * @param options.fixes whether the fix record is on, false for a machine with `tickets.fixRedMain` off
 * @param options.records the dependency tickets the fix record starts with
 */
function world(options: WorldOptions = {}) {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(job(1), LOG);
  for (const number of [1800, 1801]) host.seedPull(REPO, number, { head: HEAD });
  const path = join(temporaryDirectory("main-red-"), "dependency-tickets.json");
  saveState(path, { tickets: options.records ?? {}, reruns: {} });
  const box: QueueBox = { queue: emptyQueue(2) };
  const said: string[] = [];
  const context = {
    codeHost: host, now: () => Date.parse("2026-11-10T12:00:00Z"), flakes: { record: () => {}, view: () => [] }, repliesRead: new Set<string>(), ownLogin: { value: "a11ign-workers" }, settings: { stateDir: temporaryDirectory("main-red-state-") },
    ...(options.fixes === false ? {} : { fixes: fixReadsOf(path, () => box.queue, (line) => { said.push(line); }) }),
  } as unknown as PoolContext;
  return { host, ctx: context, box, path, said, set: (records: Record<string, DependencyEntry>) => saveState(path, { tickets: records, reruns: {} }) };
}

test("A11-428: a check held as red on main with no owner is recorded with its error lines, and the board asks the writer for one fix ticket that quotes them", async () => {
  const made = world();
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  assert.deepEqual(held.checkHeads?.[FIRST_URL], {
    head: HEAD, step: "not-ours", note: `${CHECK} is red on main / not this run's`, notOurs: { [CHECK]: null }, waitingOnMain: [CHECK], unowned: { [CHECK]: ERROR_LINES },
  }, "the card reads as it did, and the check is recorded as no one's, with the lines of its log");
  made.box.queue = { ...made.box.queue, entries: [held] };
  const requests = fixRequests(made.box.queue, {});
  assert.deepEqual(requests.map(({ key, repository }) => [key, repository]), [[KEY, REPO]], "one request, for the repository and the check");
  const text = await requests[0]!.request("A11", "A11-251");
  assert.match(text, /^unattended: file one ticket/, "the writer takes the unattended create");
  assert.ok(text.includes("```text\nnot ok 3 - migrate-host collects no tests\nAssertionError: expected 1 to equal 0\n```"), "the check's error lines are quoted as data");
  assert.ok(text.includes("- **Labels:** the `Ticket mode` goal label. Set no Bucket label") && !text.includes("**Bucket:**"), "it carries the Ticket mode goal label, and no Bucket, which this team has no group for");
  assert.ok(text.includes(`- **Check:** \`${CHECK}\``) && text.includes(`  - ${FIRST_URL}`) && text.includes("- **Team:** `A11`"), "it names the check, the pull request it holds and the team");
});

test("A11-428: one fix ticket serves every pull request held on the same check: one request for both, and both cards name the fix once it is asked for and once it is filed", async () => {
  const made = world();
  const first = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  const second = await hold(made, { entry: run("A11-501", SECOND_URL), url: SECOND_URL });
  made.box.queue = { ...made.box.queue, entries: [first, second] };
  const requests = fixRequests(made.box.queue, {});
  assert.equal(requests.length, 1, "one request for the repository and the check");
  const text = await requests[0]!.request("A11", "A11-251");
  assert.ok(text.includes(`  - ${FIRST_URL}\n  - ${SECOND_URL}`), "naming both pull requests it holds");
  made.set({ [KEY]: { state: "requested", writerRun: "wdep-1", at: 1, attempts: 0 } });
  const asked = await hold(made, { entry: first, url: FIRST_URL });
  assert.equal(asked.checkHeads?.[FIRST_URL]?.note, `${CHECK} is red on main / not this run's; a fix ticket is being filed`);
  made.set({ [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } });
  for (const [entry, url] of [[first, FIRST_URL], [second, SECOND_URL]] as const) {
    await assertNamesFix(made, entry, url);
  }
  const filed = [await hold(made, { entry: first, url: FIRST_URL }), await hold(made, { entry: second, url: SECOND_URL })];
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: filed }, { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } }), [], "no second request");
});

test("A11-428: a named owner still wins: a Blocked-by line names the owner, and no fix ticket is asked for that check", async () => {
  const made = world({ records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL, read: feedback([CHECK], { body: "Refs A11-500\n\nBlocked-by: A11-381" }) });
  const record = held.checkHeads?.[FIRST_URL];
  assert.equal(record?.note, `${CHECK} is red on main / not this run's; owned by A11-381`);
  assert.deepEqual([record?.unowned, record?.fixes], [undefined, undefined], "the check is recorded as owned, and names no fix of the board's");
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [held] }, {}), [], "nothing is asked for");
});

test("A11-428: a fix ticket that does not land stays the owner: its run ended needs-human, and the held cards still name it, with no new request", async () => {
  const made = world({ records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  made.box.queue = { ...made.box.queue, entries: [fixRun("open")] };
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  assert.equal(held.checkHeads?.[FIRST_URL]?.note, `${CHECK} is red on main / not this run's; owned by A11-600`);
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [...made.box.queue.entries, held] }, { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } }), []);
  assert.deepEqual(made.host.branchUpdates.asked, [], "and nothing is updated");
});

test("A11-428: when the fix ticket's pull request merges, every pull request held on the check is brought up to date with main, though main runs no CI, and the card says why its checks run again", async () => {
  const made = world({ records: { [fixKey("a11ign/toolchain", "gate")]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  for (const number of [40, 41]) made.host.seedPull("a11ign/toolchain", number, { head: HEAD });
  const runs = [run("A11-510", toolchain(40)), run("A11-511", toolchain(41))].map((entry) => ({ ...entry, paths: ["toolchain:src/"] }) as unknown as Entry);
  const held = [await hold(made, { entry: runs[0]!, url: toolchain(40), read: feedback(["gate"]), reds: elsewhere }), await hold(made, { entry: runs[1]!, url: toolchain(41), read: feedback(["gate"]), reds: elsewhere })];
  assert.deepEqual(held.map((entry, at) => entry.checkHeads?.[toolchain(40 + at)]?.fixes), [{ gate: "A11-600" }, { gate: "A11-600" }], "both are held on gate, owned by the board's fix");
  made.box.queue = { ...made.box.queue, entries: [fixRun("open")] };
  await hold(made, { entry: held[0]!, url: toolchain(40), read: feedback(["gate"]), reds: elsewhere });
  assert.deepEqual(made.host.branchUpdates.asked, [], "nothing is updated while the fix is open");
  made.box.queue = { ...made.box.queue, entries: [fixRun("merged")] };
  const updated = [await hold(made, { entry: held[0]!, url: toolchain(40), read: feedback(["gate"]), reds: elsewhere }), await hold(made, { entry: held[1]!, url: toolchain(41), read: feedback(["gate"]), reds: elsewhere })];
  assert.deepEqual(made.host.branchUpdates.asked.map(({ url, expectedHead }) => [url, expectedHead]), [[toolchain(40), HEAD], [toolchain(41), HEAD]], "both are updated from main, at the heads they were read at");
  for (const [at, entry] of updated.entries()) {
    assert.deepEqual(entry.checkHeads?.[toolchain(40 + at)], { head: HEAD, step: "updated", note: "A11-600 merged with the fix for gate: updated from main, so the checks run again", applied: ["A11-600"] });
  }
  assert.deepEqual(made.host.calls.filter((call) => /merge/i.test(call)), [], "the board merges nothing of its own: the fix merged through the repository's flow");
});

test("A11-428: red again on the new head, and red nowhere else, is the pull request's own: rerun once, then a worker round with its log lines", async () => {
  const made = world({ records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  const updated = run("A11-500", FIRST_URL, { checkHeads: { [FIRST_URL]: { head: HEAD, step: "updated", note: "A11-600 merged with the fix for checks (unit): updated from main, so the checks run again" } } });
  made.box.queue = { ...made.box.queue, entries: [fixRun("merged")] };
  const read = feedback([CHECK], { head: NEW_HEAD });
  const first = await answerChecks(made.ctx, updated, { open: [{ url: FIRST_URL, read }], foreign: redOn([]) });
  assert.deepEqual([first.heads[FIRST_URL]?.step, made.host.checksAndClaims.reruns], ["rerun", [[job(1)]]], "rerun once, as A11-300 does");
  const again = await answerChecks(made.ctx, { ...updated, checkHeads: first.withoutRound } as Entry, { open: [{ url: FIRST_URL, read }], foreign: redOn([]) });
  assert.equal(again.heads[FIRST_URL]?.step, "round");
  assert.ok((again.feedback ?? "").includes(`${CHECK} failed on the head commit of ${FIRST_URL}:\n  ${ERROR_LINES[0]}`), "the round has the check's log lines");
  assert.deepEqual(made.host.branchUpdates.asked, [], "and nothing is updated again");
});

test("A11-428: a pull request the board cannot update after the fix merged keeps the fix as its owner, says why, and asks for no new fix", async () => {
  const made = world({ records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  made.box.queue = { ...made.box.queue, entries: [fixRun("merged")] };
  const stacked = await hold(made, { entry: held, url: FIRST_URL, read: feedback([CHECK], { base: "admin/a11-150" }) });
  assert.equal(stacked.checkHeads?.[FIRST_URL]?.note, `${CHECK} is red on main / not this run's; owned by A11-600; A11-600 merged, but the board cannot update from main (it is based on admin/a11-150, not on main): a person updates it`);
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [stacked] }, { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } }), [], "the check is not asked for again while it waits for its update");
  made.host.branchUpdates.answers.set(FIRST_URL, { kind: "refused", reason: "HTTP 422" });
  const refused = await hold(made, { entry: held, url: FIRST_URL });
  assert.equal(refused.checkHeads?.[FIRST_URL]?.note, `${CHECK} is red on main / not this run's; owned by A11-600; A11-600 merged, but the board could not update from main (HTTP 422), asked again next watch`);
});

test("A11-428: the fix after a merged fix is a new key, so a check red on main again is asked for again; a writer run that filed nothing is the same key, asked again by the sweep's own rule", () => {
  const filed: DependencyEntry = { state: "filed", ticket: "A11-600", queue: true, queued: true };
  assert.deepEqual(currentFix({ [KEY]: filed }, REPO, { check: CHECK, merged: isMerged }), { key: `${KEY} after A11-600`, entry: undefined, lastMerged: "A11-600" });
  assert.deepEqual(currentFix({ [KEY]: filed }, REPO, { check: CHECK, merged: () => false }), { key: KEY, entry: filed, lastMerged: null });
  const failed: DependencyEntry = { state: "failed", attempts: 1, at: 1, reason: "the run made no ticket" };
  assert.deepEqual(currentFix({ [KEY]: failed }, REPO, { check: CHECK, merged: isMerged }), { key: KEY, entry: failed, lastMerged: null });
});

test("A11-428: with tickets.fixRedMain off, a held check is recorded and read as it was before: no error lines, no fix, and nothing to ask for", async () => {
  const made = world({ fixes: false, records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  assert.deepEqual(held.checkHeads?.[FIRST_URL], { head: HEAD, step: "not-ours", note: `${CHECK} is red on main / not this run's`, notOurs: { [CHECK]: null }, waitingOnMain: [CHECK] });
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [held] }, {}), []);
});

test("A11-428: a fix record that cannot be read names no fix, and says why once", async () => {
  const made = world();
  const { writeFileSync } = await import("node:fs");
  writeFileSync(made.path, "{ not json");
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  await hold(made, { entry: held, url: FIRST_URL });
  assert.equal(held.checkHeads?.[FIRST_URL]?.note, `${CHECK} is red on main / not this run's`);
  assert.equal(made.said.length, 1);
  assert.match(made.said[0]!, /fix tickets for checks red on main cannot be read/);
});

test("A11-428: a stale record asks for nothing: a held pull request that merged or closed, or a run that left finished, keeps its last record, which names no check to fix", async () => {
  const made = world();
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  assert.equal(fixRequests({ ...made.box.queue, entries: [held] }, {}).length, 1, "the open, finished run's hold is asked for");
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [{ ...held, pullStates: { [FIRST_URL]: "closed" } } as Entry] }, {}), [], "its pull request closed: nothing");
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [{ ...held, phase: "running" } as Entry] }, {}), [], "its run is answering a round: nothing");
});

test("A11-428: a pull request held afresh after the fix merged names that fix and is brought up to date for it, and no second fix is asked for until it is red again after taking it", async () => {
  const made = world({ records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  made.box.queue = { ...made.box.queue, entries: [fixRun("merged")] };
  const fresh = await hold(made, { entry: run("A11-501", SECOND_URL), url: SECOND_URL });
  assert.equal(fresh.checkHeads?.[SECOND_URL]?.note, `${CHECK} is red on main / not this run's; owned by A11-600`, "the merged fix it has not taken is its owner");
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [fresh] }, { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } }), [], "no second fix is asked for");
  const updated = await hold(made, { entry: fresh, url: SECOND_URL });
  assert.deepEqual([updated.checkHeads?.[SECOND_URL]?.step, made.host.branchUpdates.asked.map(({ url }) => url)], ["updated", [SECOND_URL]], "the next watch brings it up to date with main");
  const again = await hold(made, { entry: updated, url: SECOND_URL, read: feedback([CHECK], { head: NEW_HEAD }) });
  const record = again.checkHeads?.[SECOND_URL];
  assert.deepEqual([record?.note, record?.fixes, record?.applied], [`${CHECK} is red on main / not this run's`, undefined, ["A11-600"]], "red on main again after taking the fix: it is no one's");
  assert.deepEqual(fixRequests({ ...made.box.queue, entries: [...made.box.queue.entries, again] }, { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } }).map(({ key }) => key), [`${KEY} after A11-600`], "so a new fix is asked for, under the next key");
  assert.equal(made.host.branchUpdates.asked.length, 1, "and the pull request is not updated again for the fix it took");
});

test("A11-428: an update that finds the branch already has the fix takes the fix, and the hold is read afresh: no update on every watch", async () => {
  const made = world({ records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  const held = await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL });
  made.box.queue = { ...made.box.queue, entries: [fixRun("merged")] };
  made.host.branchUpdates.answers.set(FIRST_URL, { kind: "up-to-date" });
  const first = await hold(made, { entry: held, url: FIRST_URL });
  assert.deepEqual([first.checkHeads?.[FIRST_URL]?.step, first.checkHeads?.[FIRST_URL]?.applied, first.checkHeads?.[FIRST_URL]?.fixes], ["not-ours", ["A11-600"], undefined]);
  await hold(made, { entry: first, url: FIRST_URL });
  assert.equal(made.host.branchUpdates.asked.length, 1, "asked once");
});

test("A11-428: a held pull request whose fix merged while its run holds a workspace is answered as any hold is, on every watch: a check no longer red elsewhere goes back to the run", async () => {
  const made = world({ records: { [KEY]: { state: "filed", ticket: "A11-600", queue: true, queued: true } } });
  const held = { ...(await hold(made, { entry: run("A11-500", FIRST_URL), url: FIRST_URL })), workspace: "w2" } as Entry;
  made.box.queue = { ...made.box.queue, entries: [fixRun("merged")] };
  const stillHeld = await hold(made, { entry: held, url: FIRST_URL });
  assert.equal(stillHeld.checkHeads?.[FIRST_URL]?.note, `${CHECK} is red on main / not this run's; owned by A11-600`, "it still names the fix, and is not updated under the worker");
  const own = await answerChecks(made.ctx, held, { open: [{ url: FIRST_URL, read: feedback([CHECK]) }], foreign: redOn([]) });
  assert.equal(own.heads[FIRST_URL]?.step, "rerun", "red nowhere else: the A11-300 rerun, as before");
  assert.deepEqual(made.host.branchUpdates.asked, []);
});
