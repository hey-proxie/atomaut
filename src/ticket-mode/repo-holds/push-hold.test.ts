// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, git and the clock are all injected fakes; nothing is spawned and nothing leaves the machine
/**
 * HEY-109: after a11ign/agent-org moved to hey-proxie/atomaut the board kept starting that repository's tickets, and each did hours of work and was refused at the end (A11-310, A11-586, A11-587, A11-588). One run's push check refused twice for
 * the access reason now holds the repository: its queued runs stay queued, with the reason on their cards, until a push works or a person releases it.
 */
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runStatus, waitNote } from "../board-view/pull-status-and-notes.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { heldRuns } from "../pool-start/pool-figures.ts";
import { queueView } from "../queue-view/queue-view.ts";
import { logOf } from "../queue/run-log.ts";
import { loadQueue, saveQueue } from "../queue-store/queue.ts";
import { createBoard } from "../server.ts";
import { ticketFolder, ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { releaseSettledHolds, recordPushCheck } from "./push-hold.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ErrorAnswer } from "../remote-access/remote-proxy.types.ts";
import type { PoolSetup, PushReply, RepositoryHoldsAnswer, RunCard, StderrCapture, WhileLogged } from "./push-hold.types.ts";
import assert from "node:assert/strict";

const CLONE = "nbl-ui-netbox";
const OTHER = "other-repo";
const CLAIM = { kind: "needs-human", escalation: "access", reason: "The workers lost push access to a11ign/atomaut: git push got a 403 and gh api repos/a11ign/agent-org returns permissions.push=false." };
const FIRST_LINE = "remote: Permission to a11ign/agent-org.git denied to the-workers[bot].";
const REMOTE = `${FIRST_LINE}\nfatal: unable to access 'https://github.com/a11ign/agent-org.git/': The requested URL returned error: 403`;
const SENTENCE = `${CLONE} is held: a run's push was refused twice (${FIRST_LINE}); a passing push check or release_repo clears it, and so does NBF-1 being Done or its pull request merging`;
const settled = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

type Run = Awaited<ReturnType<typeof pool>>;

/**
 * `keys` queued over a pool whose git answers its pushes as `push` says, each key's `plannedRepo` as `repos` names it, `max` runs at once; the first `started` keys are running.
 *
 * @param setup the keys, their repositories, how git answers, and how many run at once
 */
async function pool(setup: PoolSetup) {
  const { keys, repos, push, max = 1, started = 1 } = setup;
  const made = poolFixture({ keys, max, clones: { [CLONE]: `/repos/${CLONE}`, [OTHER]: `/repos/${OTHER}` } });
  const fake = refusingGit(push);
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, plannedRepo: repos[entry.ticket.key], paths: [`${repos[entry.ticket.key]}:src/${entry.ticket.key}.ts`] })) });
  const restarted = made.restart({ git: fake.git });
  await restarted.tick();
  for (const key of keys.slice(0, started)) made.status.set(herdrName(key), "working");
  await restarted.tick();
  return { ...made, pool: restarted, fake, keys, phases: () => keys.map((key) => made.entry(key)?.phase ?? "gone") };
}

/**
 * A git whose pushes are answered by `push` (the nth one, from 1, and the checkout it is made in: undefined takes it, a string refuses it with those words), on the branch `setBranch` last named.
 *
 * @param push how each push is answered
 */
function refusingGit(push: PushReply) {
  const head = { branch: "" };
  let pushes = 0;
  const git: Git = async (cwd, gitArguments) => {
    if (gitArguments[0] === "rev-parse") return `${head.branch}\n`;
    if (gitArguments[0] !== "push") return "";
    pushes += 1;
    const refusal = push(pushes, cwd);
    if (refusal !== undefined) throw Object.assign(new Error("Command failed"), { stderr: refusal });
    return "";
  };
  return { git, setBranch: (branch: string) => { head.branch = branch; }, pushes: () => pushes };
}

/**
 * The run `key` hands back on lost push access from a checkout of `CLONE`, the pool settles it, and the person dismisses its card: a finished run waiting on a person claims its whole repository (`overlap-hold.ts`), which would hold the
 * next run of it by itself, so what holds the next run here is the repository's hold or nothing. A run whose push worked is woken and works on: only a card in Needs you is dismissed.
 *
 * @param run the pool and its fakes
 * @param key the ticket whose run hands back
 */
async function handsBack(run: Run, key: string): Promise<void> {
  run.fake.setBranch(run.entry(key).ticket.branch);
  const others = run.keys.filter((candidate) => candidate !== key);
  for (const other of others) run.status.set(herdrName(other), "working");
  mkdirSync(join(ticketFolder(run.settings, key), CLONE), { recursive: true });
  writeFileSync(join(ticketFolder(run.settings, key), CLONE, ".git"), "gitdir: elsewhere\n");
  writeFileSync(join(ticketDirectory(run.settings, key), "outcome.json"), JSON.stringify(CLAIM));
  run.status.set(herdrName(key), "idle");
  await passes(run);
  if (run.entry(key)?.phase === "finished") await run.pool.dismiss(key);
  await passes(run);
}

/**
 * Passes of the pool, each settled, enough for a start the pass decides on to be made.
 *
 * @param run the pool and its fakes
 */
async function passes(run: Run): Promise<void> {
  for (let pass = 0; pass < 4; pass += 1) {
    await run.pool.tick();
    await settled();
  }
}

/**
 * The queue as `GET /api/queue` sends it, and the list entry of `key` in it.
 *
 * @param run the pool and its fakes
 * @param key the ticket whose card is read
 */
function cardOf(run: Run, key: string): RunCard {
  const sent = queueView({ store: run.store, pool: {}, update: () => ({ version: null, note: null, next: null }), settings: run.settings } as unknown as Parameters<typeof queueView>[0]);
  const entries = sent.entries as unknown as readonly ViewEntry[];
  return { entry: entries.find((candidate) => candidate.ticket.key === key)!, entries };
}

/**
 * The board's own routes over a queue file that holds {@link HELD}, as `pool-remove-refusal.test.ts` makes them.
 */
function boardHolding() {
  const made = poolFixture({ keys: ["NBF-1"], clones: { [CLONE]: `/repos/${CLONE}` } });
  const directory = temporaryDirectory("repo-hold-route-");
  const queuePath = join(directory, "queue.json");
  saveQueue(queuePath, HELD);
  return createBoard({ settings: made.settings, source: createFakeTracker(), codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath, choicePath: join(directory, "choice.json"), pool: made.pool, now: () => 100 });
}

const HELD: Queue = { entries: [], max: 3, paused: false, repoHolds: { [CLONE]: { kind: "push", reason: FIRST_LINE, since: 50, by: "NBF-1" }, [OTHER]: { kind: "push", reason: FIRST_LINE, since: 60, by: "NBF-9" } } };

test("HEY-109: once one run's push check fails twice with 403, a second queued ticket for the same repository does not start on the next tick, and the hold's reason is shown", async () => {
  const run = await pool({ keys: ["NBF-1", "NBF-2"], repos: { "NBF-1": CLONE, "NBF-2": CLONE }, push: () => REMOTE });
  assert.deepEqual(run.phases(), ["running", "queued"], "POSITIVE CONTROL: the second run is queued behind the cap while the first runs");
  await handsBack(run, "NBF-1");
  assert.equal(run.entry("NBF-1"), undefined, "the first run ended and its card was dismissed, which frees its slot");
  assert.ok(run.fake.pushes() >= 2, "the board tried the push itself");
  assert.equal(run.entry("NBF-2").phase, "queued", "the free slot is not given to a run that would do its work and be refused");
  assert.deepEqual(run.store.get().repoHolds, { [CLONE]: { kind: "push", reason: FIRST_LINE, since: 100, by: "NBF-1" } });
  assert.deepEqual(heldRuns(run.store.get(), 100), [{ key: "NBF-2", reason: SENTENCE }], "the health figures list the run and say why");
  const { entry, entries } = cardOf(run, "NBF-2");
  assert.deepEqual(entry.repoHold, { repo: CLONE, reason: SENTENCE });
  assert.equal(runStatus(entry, entries), "blocked");
  assert.equal(waitNote(entry, entries), SENTENCE, "the card's note is the hold's sentence");
  assert.ok(logOf(run.store.get(), "NBF-1").some((event) => event.kind === "push-check" && event.step === "failed"), "the check is logged as before");
});

test("HEY-109: a run queued on another repository starts, and a run already running is not stopped", async () => {
  const run = await pool({ keys: ["NBF-1", "NBF-2", "NBF-3", "NBF-4"], repos: { "NBF-1": CLONE, "NBF-2": CLONE, "NBF-3": OTHER, "NBF-4": CLONE }, push: () => REMOTE, max: 2, started: 2 });
  assert.deepEqual(run.phases(), ["running", "running", "queued", "queued"]);
  await handsBack(run, "NBF-1");
  assert.deepEqual(run.phases(), ["gone", "running", "running", "queued"], "NBF-3, on another clone, takes the free slot; NBF-2 keeps working; NBF-4, on the held clone, waits");
});

test("HEY-109: a push that fails for no access reason holds nothing: a timeout is no evidence the right to push is gone", async () => {
  const run = await pool({ keys: ["NBF-1", "NBF-2"], repos: { "NBF-1": CLONE, "NBF-2": CLONE }, push: () => "the push did not answer in 120 seconds" });
  await handsBack(run, "NBF-1");
  assert.equal(run.store.get().entries.some((entry) => entry.ticket.key === "NBF-1"), false, "the first run ended and was dismissed");
  assert.equal(run.store.get().repoHolds, undefined);
  assert.equal(run.entry("NBF-2").phase, "running", "and the next run starts");
});

test("HEY-109: a later passing push check releases the hold, and the queued run then starts", async () => {
  const run = await pool({ keys: ["NBF-1", "NBF-2", "NBF-3"], repos: { "NBF-1": CLONE, "NBF-2": CLONE, "NBF-3": CLONE }, push: (_n, cwd) => (cwd.includes("NBF-1") ? REMOTE : undefined), max: 2, started: 2 });
  await handsBack(run, "NBF-1");
  assert.deepEqual(Object.keys(run.store.get().repoHolds ?? {}), [CLONE], "the first check held the repository");
  assert.equal(run.entry("NBF-3").phase, "queued", "and the third run waits");
  await handsBack(run, "NBF-2");
  assert.equal(run.store.get().repoHolds, undefined, "the second run's push worked, so the hold is gone");
  assert.equal(run.entry("NBF-3").phase, "running", "and the queued run starts");
});

test("HEY-109: a hold is kept on the queue file, so a restart still holds the repository", async () => {
  const run = await pool({ keys: ["NBF-1", "NBF-2"], repos: { "NBF-1": CLONE, "NBF-2": CLONE }, push: () => REMOTE });
  await handsBack(run, "NBF-1");
  const path = join(temporaryDirectory("repo-hold-file-"), "queue.json");
  saveQueue(path, run.store.get());
  assert.deepEqual(loadQueue(path, 3).repoHolds, run.store.get().repoHolds);
});

test("HEY-109: POST /api/repo-holds/<clone>/release releases a push hold, and only that repository's", async () => {
  const [status, answer] = await boardHolding().api("POST", `/api/repo-holds/${CLONE}/release`, { body: {} }) as [number, RepositoryHoldsAnswer];
  await settled();
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(answer.repoHolds ?? {}), [OTHER], "the other repository stays held");
});

test("HEY-109: releasing a repository the board does not hold is a 404 that says so", async () => {
  const [status, answer] = await boardHolding().api("POST", "/api/repo-holds/never-held/release", { body: {} }) as [number, ErrorAnswer];
  assert.deepEqual([status, answer.error], [404, "never-held is not held"]);
});


/**
 * The lines the board writes to stderr while `act` runs.
 *
 * @param act what is run
 */
async function loggedBy(act: WhileLogged): Promise<string[]> {
  await using captured = capturingStderr();
  await act();
  return captured.lines;
}

/**
 * Send what is written to stderr into the returned lines, until the returned disposable is disposed.
 */
function capturingStderr(): StderrCapture {
  const lines: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return { lines, [Symbol.asyncDispose]: async () => { process.stderr.write = write; } };
}

test("HEY-188: a push hold clears when its ticket is Done: releaseSettledHolds logs the release", async () => {
  const run = await pool({ keys: ["NBF-1", "NBF-2"], repos: { "NBF-1": CLONE, "NBF-2": CLONE }, push: () => undefined });
  run.store.set({ ...run.store.get(), repoHolds: { [CLONE]: { kind: "push", reason: "remote: denied", since: 100, by: "NBF-1" } } });
  const context = { store: run.store } as unknown as PoolContext;
  releaseSettledHolds(context);
  assert.deepEqual(Object.keys(run.store.get().repoHolds ?? {}), [CLONE], "an open ticket keeps its hold");
  const queue = run.store.get();
  run.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "NBF-1" ? { ...entry, trackerState: "completed" } : entry)) });
  const lines = await loggedBy(async () => releaseSettledHolds(context));
  assert.equal(run.store.get().repoHolds, undefined, "the hold is released");
  assert.ok(lines.some((line) => line.includes(`${CLONE} is no longer held: NBF-1 is Done`)), "and the log says so");
});

test("HEY-188: recordPushCheck for HEY-184's merge-queue refusal leaves repoHolds empty", async () => {
  const queued = "remote: error: GH006: Protected branch update failed.\nremote: - A pull request for this branch has been added to a merge queue. Branches that\nremote:   are queued for merging cannot be updated. To modify this branch, dequeue the\nremote:   associated pull request.";
  const run = await pool({ keys: ["NBF-1"], repos: { "NBF-1": CLONE }, push: () => queued });
  recordPushCheck({ store: run.store, now: () => 1 } as unknown as PoolContext, "NBF-1", { ok: false, repo: CLONE, error: `${CLONE}: ${queued}` });
  assert.equal(run.store.get().repoHolds, undefined);
});
