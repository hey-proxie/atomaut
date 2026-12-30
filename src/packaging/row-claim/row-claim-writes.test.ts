/**
 * The four label creates may go out in one batch, because each one create-or-updates a label to the same colour and description, so none depends on another and each is idempotent.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { present } from "../../lib/present.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { REPO } from "../../project/project-identity.ts";
import type { Act, GhAnswer, GhCall, SaidAloud } from "../../row-claim.types.ts";
import { claimRow } from "../../row-claim/claim-writes/label-claim.ts";
import { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";
import { moveProjectStatus } from "../../row-claim-program.ts";
import type { FakeRows, ProjectStatusMove, StatusReasonOutcome, ThrownOrReturned, UnknownAct } from "./row-claim-writes.types.ts";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const REST = "\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";
const BODY = `## Region\n\nNo file declared here.\n${REST}`;
const FOUR = ["in-progress", "session:worker-3566", "started", "was-ready"];

afterEach(() => forgetActivation());

/**
 * `run` for a claim whose `gh` is the code host's: it is for `git` and the board snapshot only, so a `gh` through it is a loud mistake, and a claim handed it makes no batch of its own.
 * @param command the command the claim tried to run
 */
const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

/**
 * `rows` with the create of a `refuse`d label refused, as `gh` refuses a create: the operation throws for that label alone. The rows handed in are not changed.
 * @param refuse the label names whose create is refused
 */
const refusing = (refuse: string[]) => (rows: FakeRows) => ({
  ...rows,
  ensureLabelIn: (request: Parameters<FakeRows["ensureLabelIn"]>[0]) => {
    if (refuse.includes(request.name)) throw Object.assign(new Error("Command failed: gh label create"), { status: 1, stderr: "HTTP 502", stdout: "" });
    return rows.ensureLabelIn(request);
  },
});

/**
 * The fake code host holding a ready row 3566 of the tracker's repository, watched: `ops` are the operations asked of the rows in order. A label the code host is refused a create of is `refuse`d.
 * @param options the labels the code host refuses to create
 * @param options.refuse the label names whose create the code host refuses
 */
function fakeClaim({ refuse = [] as string[] } = {}) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(3566, fakeRow(host.rowsWorld, 3566, { title: "A row", labels: ["ready"], body: BODY }));
  const watched = watchedRows({ ...host, rows: refusing(refuse)(host.rows) });
  substituteCodeHost(watched.host);
  const ops = () => watched.calls.map((call) => call.op);
  return { world: host.rowsWorld, calls: watched.calls, ops };
}

/**
 * A batch that answers every create and notes each batch it was handed; a label in `refuse` fails in the batch.
 * @param batches the list each batch handed in is noted on
 * @param refuse the label names that fail in the batch
 */
function fakeBatch(batches: GhCall[][], refuse: string[] = []) {
  return (calls: GhCall[]): GhAnswer[] => {
    batches.push(calls);
    return calls.map((call) => (refuse.includes(call.args[2]) ? { failed: true as const, stdout: "", stderr: "HTTP 502", status: 1 } : { stdout: "" }));
  };
}

/**
 * The stderr a claim wrote while it ran: a batch that could not run is said aloud, never swallowed.
 * @param act the claim to run while stderr is captured
 * @returns the claim's result and the lines written to stderr
 */
function saidAloud<T>(act: Act<T>): SaidAloud<T> {
  const said: string[] = [];
  const write = captureStderr(said);
  try { return { result: act(), said }; } finally { process.stderr.write = write; }
}

function captureStderr(said: string[]) {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { said.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return write;
}

const claim = (dependencies: Record<string, unknown>) => claimRow(3566, "worker-3566", { run: noGh as never, moveStatus: () => ({ moved: true }), ...dependencies } as never);
const outcomeOf = (act: UnknownAct) => { try { return { returned: act() }; } catch (error) { return { threw: (error as Error).message }; } };

function thrownOrReturned(act: UnknownAct): ThrownOrReturned {
  try { return { direct: act() }; } catch (error) { return { thrown: error as Error }; }
}

function claimThenClearPostFailure({ fake, issueNumber, mySession, deps }: { fake: ReturnType<typeof twoRepos>; issueNumber: number; mySession: string; deps: object; }) {
  try {
    return claimRow(issueNumber, mySession, { ...deps, drained: [], instance: { spare: false, rows: [] }, persistent: false, run: noGh } as never);
  } finally {
    fake.world.failures.delete("postRowComment");
  }
}

test("POSITIVE CONTROL: the one-at-a-time claim makes the four label creates in order, each before the label set", () => {
  const fake = fakeClaim();
  const result = claim({});
  assert.equal(result.claimed, true, "a clear row is claimed, so the calls below are the ones a claim makes");
  assert.deepEqual(fake.world.labelsCreated, FOUR, "the four labels, in the order the claim names them");
  const ops = fake.ops();
  assert.deepEqual(ops.filter((op) => op === "ensureLabelIn"), Array.from({ length: 4 }, () => "ensureLabelIn"));
  assert.ok(ops.indexOf("setRowLabels") > ops.lastIndexOf("ensureLabelIn"), "every create is before the label set");
});

test("the four creates go out in ONE batch, the code host's four commands, and the code host is not asked to create them again", () => {
  const batches: GhCall[][] = [];
  const fake = fakeClaim();
  const result = claim({ labelBatch: fakeBatch(batches) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1, "one batch, not one per label");
  assert.deepEqual(batches[0].map((call) => call.args[2]), FOUR, "the four commands, in the order the claim names them, none added and none dropped");
  assert.ok(batches[0].every((call) => call.args[1] === REPO), "each names the tracker's repository");
  assert.deepEqual(fake.ops().filter((op) => op === "ensureLabelIn"), [], "a create the batch answered is not asked of the code host again");
});

test("NOTHING AROUND THE LABEL SET MOVES: the fresh label read, the set and the re-read stay one at a time, in order, after the creates", () => {
  const sequential = fakeClaim();
  claim({});
  const oneByOne = sequential.ops().filter((op) => op !== "ensureLabelIn");
  const batched = fakeClaim();
  const batches: GhCall[][] = [];
  claim({ labelBatch: fakeBatch(batches) });
  assert.deepEqual(batched.ops().filter((op) => op !== "ensureLabelIn" && op !== "ensureLabelArgs"), oneByOne, "every call but the creates is the one-at-a-time claim's own, in its own order");
  assert.deepEqual(batches[0].filter((call) => call.args.includes("setRowLabels") || call.args[0] === "fake-read"), [], "no label set or read is in the batch");
  const ops = batched.ops();
  const reads = ops.map((op, at) => (op === "readRestRow" ? at : -1)).filter((at) => at >= 0);
  const put = ops.indexOf("setRowLabels");
  assert.ok(reads.some((at) => at < put) && reads.some((at) => at > put), "a label read right before the set and the re-read after it");
});

test("a REFUSED create is retried one at a time, and the claim says what the one-at-a-time claim says", () => {
  const sequentialFake = fakeClaim({ refuse: ["session:worker-3566"] });
  const before = outcomeOf(() => claim({}));
  assert.ok("threw" in before, "positive control: a refused create stops the claim today");
  assert.equal(sequentialFake.ops().includes("setRowLabels"), false);
  const batches: GhCall[][] = [];
  const fake = fakeClaim({ refuse: ["session:worker-3566"] });
  const { result: together, said } = saidAloud(() => outcomeOf(() => claim({ labelBatch: fakeBatch(batches, ["session:worker-3566"]) })));
  assert.deepEqual(together, before, "the same throw");
  assert.equal(fake.ops().includes("setRowLabels"), false, "and nothing was written to the row");
  assert.deepEqual(fake.world.labelsCreated, FOUR.slice(0, 1), "the creates ran one at a time, up to the refused one, as before");
  assert.ok(said.some((line) => /NOTE: .*label/.test(line)), "the batch's failure is said aloud, not swallowed");
});

test("a batch that cannot START does not stop the claim: the creates run one at a time", () => {
  const fake = fakeClaim();
  const { result, said } = saidAloud(() => claim({ labelBatch: () => { throw new Error("spawn node ENOENT"); } }));
  assert.equal(result.claimed, true);
  assert.deepEqual(fake.world.labelsCreated, FOUR, "all four, through the code host");
  assert.ok(said.some((line) => /spawn node ENOENT/.test(line)), "and the reason is said aloud");
});

test("THE WIRING: the real batch is the default only when `run` is the real `gh`, and the creates take it from there", () => {
  const source = readFileSync(resolve(here, "row-claim/claim-writes/label-claim.ts"), "utf8");
  assert.match(source, /labelBatch = defaultBatchFor\(run\)/);
  assert.match(source, /function defaultBatchFor\([^)]*\)[^{]*\{\s*return run === defaultRun \? runBatch : undefined;/);
  const writes = readFileSync(resolve(here, "row-claim/claim-decision-and-label-writes.ts"), "utf8");
  const apply = writes.slice(writes.indexOf("\nexport function applyClaimLabels("), writes.indexOf("\n/**", writes.indexOf("\nexport function applyClaimLabels(")));
  assert.match(apply, /ensureLabelsExist\([^)]*batch: labelBatch/, "`applyClaimLabels` hands the batch to the creates");
  assert.ok(apply.indexOf("ensureLabelsExist(") < apply.indexOf("fetchLabels(issueNumber"), "and they are still made BEFORE the fresh label read");
});

const PRIMARY_REPO = REPO;
const KEYED_REPO = "a11ign/agent-org";
const KEYED = { key: "agent-org", repo: KEYED_REPO, board: { owner: "a11ign", number: 9 } };
const KEYED_SESSION = "worker-agent-org-481";
const KEYED_FOUR = ["in-progress", `session:${KEYED_SESSION}`, "started", "was-ready"];

/** The operations that write a row, and the card move: whose repository a keyed claim must get right. */
const WRITE_OPS = new Set(["ensureLabelIn", "setRowLabels", "editRowLabels", "postRowComment"]);

/** Two repositories, each holding a `ready` row 481; the code host is watched, and a Status move is kept whole (the fake would put it on the home row of the same number). */
function twoRepos() {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = PRIMARY_REPO;
  world.rows.set(481, fakeRow(world, 481, { title: "A row", labels: ["ready"], body: BODY, onBoard: true }));
  world.foreignRows.set(`${KEYED_REPO}#481`, fakeRow(world, 481, { title: "A row", labels: ["ready"], body: BODY, onBoard: true }));
  const moves: ProjectStatusMove[] = [];
  const base = host.rows;
  const rows = { ...base, setProjectStatus: (request: ProjectStatusMove) => { moves.push(request); } } as unknown as typeof base;
  const watched = watchedRows({ ...host, rows });
  substituteCodeHost(watched.host);
  const calls = watched.calls;
  const writes = () => calls.filter((call) => WRITE_OPS.has(call.op));
  return { world, calls, moves, writes, keyed: () => present(world.foreignRows.get(`${KEYED_REPO}#481`), "the keyed repository's row 481"), primary: () => present(world.rows.get(481), "the primary repository's row 481") };
}

const keyedClaim = (dependencies: Record<string, unknown>) =>
  claimRow(481, KEYED_SESSION, { tracker: KEYED, run: noGh as never, drained: [], instance: { spare: false, rows: [] }, persistent: false, ...dependencies } as never);

test("a11ign/a11ign#4737: a keyed claim writes `a11ign/agent-org` and NOT `a11ign/a11ign` -- the code host is asked with the repository of every write", () => {
  const fake = twoRepos();
  const result = keyedClaim({ moveStatus: (n: number, status: string, options?: object) => moveProjectStatus(n, status, { ...options, log: () => {} }) });
  assert.equal(result.claimed, true);
  const writes = fake.writes();
  assert.ok(writes.length >= 6, `the creates, the label set, the claim record and the card move are all writes: ${writes.length + fake.moves.length}`);
  for (const write of writes) assert.equal(write.request.repo, KEYED_REPO, `write ${write.op}`);
  assert.deepEqual(writes.filter((call) => call.request.repo === PRIMARY_REPO), [], "no write named the first tracker's repository");
  assert.deepEqual(fake.world.labelsCreated, KEYED_FOUR, "the four lifecycle labels are created in the keyed repository");
  const readsOfPrimary = fake.calls.filter((call) => call.request?.repo === PRIMARY_REPO && !["openPullsWithFilesOf", "openPullReviewsOf"].includes(call.op));
  assert.deepEqual(readsOfPrimary.map((call) => call.op), [],
    "nor was its row read: the one call that names it is B4's read of the open pull requests of every declared CODE repository, which is not a row's");
});

test("a11ign/a11ign#4737: the same number as a primary row (481) is untouched -- its labels, its comments and its card", () => {
  const fake = twoRepos();
  keyedClaim({});
  assert.deepEqual(fake.primary().labels, ["ready"], "the first tracker's 481 is exactly `ready` as it was");
  assert.deepEqual(fake.primary().comments, []);
  assert.ok(fake.keyed().labels.includes("in-progress"), "control: the keyed 481 is the one that was claimed");
  assert.deepEqual(fake.moves.map((move) => move.url), [`https://github.com/${KEYED_REPO}/issues/481`]);
});

test("a11ign/a11ign#4737: the batched creates of a keyed claim name the keyed repository too, and nothing the batch holds is the first tracker's", () => {
  const fake = twoRepos();
  const batches: GhCall[][] = [];
  const result = keyedClaim({ labelBatch: fakeBatch(batches) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].map((c) => c.args[2]), KEYED_FOUR);
  assert.deepEqual([...new Set(batches[0].map((c) => c.args[1]))], [KEYED_REPO]);
  assert.deepEqual(fake.world.labelsCreated, [], "and none of them was created again, one by one");
});

test("a11ign/a11ign#4737: a DECLARED board moves THAT board's card (its own owner and number); a tracker with NONE claims with labels alone and says so", () => {
  const declared = twoRepos();
  keyedClaim({});
  assert.deepEqual(declared.moves.map((move) => [move.owner, move.projectNumber]), [["a11ign", 9]], "the declared board's number, not the first tracker's");

  const none = twoRepos();
  const said: string[] = [];
  const result = claimRow(481, KEYED_SESSION, { tracker: { key: "agent-org", repo: KEYED_REPO } as never, run: noGh as never, drained: [], instance: { spare: false, rows: [] },
    persistent: false, moveStatus: (n: number, status: string, options?: object) => moveProjectStatus(n, status, { ...options, log: (line: string) => { said.push(line); } }) } as never);
  assert.equal(result.claimed, true, "the labels are the claim");
  assert.deepEqual(none.moves, [], "no board of any kind is touched, the first tracker's included");
  assert.match((result as StatusReasonOutcome).statusReason, /^no board declared for tracker `agent-org`/);
  assert.ok(none.keyed().labels.includes("in-progress"));
  assert.deepEqual(none.primary().labels, ["ready"]);
});

const missing = (status: number) => Object.assign(new Error(`Command failed: git (exit ${status})`), { status, stdout: "", stderr: "" });

test("a11ign/a11ign#4737: a half-finished keyed claim (labels written, then the worktree or record failed) is ROLLED BACK in the same call, and says so", () => {
  const fake = twoRepos();
  const git: string[][] = [];
  const failingClaim = ((issueNumber: number, mySession: string, dependencies: object) => {
    fake.world.failures.set("postRowComment", new Error("HTTP 502 posting the claim record"));
    return claimThenClearPostFailure({ fake, issueNumber, mySession, deps: dependencies });
  }) as never;
  const run = (command: string, arguments_: string[]) => {
    if (command !== "git") return noGh(command);
    git.push(arguments_);
    if (arguments_.includes("rev-parse")) throw missing(1);
    if (arguments_.includes("ls-remote") && arguments_.includes("--exit-code")) throw missing(2);
    return "";
  };
  const { thrown, direct } = thrownOrReturned(() => claimWithWorktree(481, KEYED_SESSION, { branch: "agent/x-agent-org-481", worktree: "../wt-agent-org-481", run: run as never, claim: failingClaim,
    stamp: () => {}, exists: () => false, claimDeps: { tracker: KEYED, moveStatus: () => ({ moved: true }) }, clone: "/clones/agent-org" }));
  assert.ok(thrown, `the original failure is still raised: ${JSON.stringify(direct)} ${JSON.stringify(git)}`);
  assert.match(thrown.message, /HTTP 502 posting the claim record/);
  assert.match(thrown.message, /UNDONE IN THE SAME CALL/);
  assert.deepEqual(fake.keyed().labels, ["ready"], "the keyed row is `ready` again: the labels were written and then taken back");
  assert.deepEqual(fake.primary().labels, ["ready"]);
  assert.ok(git.some((arguments_) => arguments_.includes("worktree") && arguments_.includes("remove")), "and the tree this call made is removed");
  assert.ok(git.every((arguments_) => arguments_[0] === "-C" && arguments_[1] === "/clones/agent-org"), "every git call of the keyed claim names the keyed clone");
});
