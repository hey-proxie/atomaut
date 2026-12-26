// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GH_READS -- #3045. Importing anything from `work-gate.ts` reaches `defaultRun`, and this file never lets it run: every read is answered by the fake code host's rows (A11-160, step 6), which `install` seeds. Measured 2026-10-02 with `gh` off `PATH` and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset.
/**
 * The gate decides whether two heads are the same work by their patch alone, never by the commit headline or by ancestry.
 * An unread patch is never an equal one.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, appendFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { withPatchIds } from "../../work-gate/causes/pr-reviews.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { patchIdOfDiff } from "../../review/review-verdict.ts";
import { readLedger, endedRuns, ledgerLine, WAKE_TTL_MS } from "../../wake/session-endings.ts";
import { undelivered, RESET } from "../../wake/seat-reset.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { ChecksOptions, DependabotOptions, Delivery, LedgerStep, Order, Pr, Seed, SeedFor, TickStep } from "./verdict-valid-while-patch-unchanged.test.types.ts";

afterEach(() => forgetActivation());

const GREEN = [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];
const PENDING = [{ name: "ci", status: "IN_PROGRESS", conclusion: null }];
const oid = (c: string) => c.repeat(40);
const AUTHORED = oid("a");
const MERGES = [oid("b"), oid("c"), oid("d"), oid("e")];
const REBASED = oid("f");

/**
 * A one-file diff. `hunk` and `context` are what a merge from `main` changes without touching the PR's own lines.
 * @param added the PR's own line, the one the diff adds
 * @param hunk the hunk header's line numbers, `-3,3 +3,3` by default
 * @param context the unchanged line the hunk shows around the change
 */
const diffOf = (added: string, hunk = "-3,3 +3,3", context = "unchanged line") =>
  `diff --git a/src/f.txt b/src/f.txt\nindex 1111111..2222222 100644\n--- a/src/f.txt\n+++ b/src/f.txt\n@@ ${hunk} @@\n ${context}\n-old line\n+${added}\n`;
const PATCH_A = (hunk?: string, context?: string) => diffOf("the PR's own line", hunk, context);
const PATCH_B = diffOf("the PR's own line, edited while resolving a conflict");

/** The compares the fake holds: abbreviations resolve, as GitHub's do, and a head it holds none of is refused like a 404. */
class ResolvingDiffs extends Map<string, string | Error> {
  private readonly diffs: Record<string, string>;

  constructor(diffs: Record<string, string>) {
    super();
    this.diffs = diffs;
  }
  override get(key: string) {
    const wanted = key.split("...", 2)[1];
    const found = Object.keys(this.diffs).find((h) => h.startsWith(wanted) || wanted.startsWith(h));
    return found === undefined ? new Error(`HTTP 404: no ${wanted}`) : this.diffs[found];
  }
}

const seedOf = (diffs: Record<string, string>, { commits = [], ...over }: Partial<Seed> = {}): Seed => ({ diffs, commits, failing: {}, calls: [], unreadable: false, refuseAll: false, ...over });

const fakeGh = seedOf;
const refusingGh = seedOf({}, { refuseAll: true });

/** The identities every pull request here is written by. The fixture host does not declare them, so the test supplies its own. */
const TEST_IDENTITIES = { exact: ["a11ign-ai-workers", "worker-1", "dependabot[bot]"], pattern: [] };

const pr = (n: number, head: string, extra: Pr = {}): Pr => ({ number: n, isDraft: false, headRefOid: head, statusCheckRollup: GREEN,
  author: { login: "worker-1" }, isCrossRepository: false, comments: [], labels: [{ name: "session:worker-1" }], ...extra });
const verdictAt = (n: number, word: string) =>
  ({ body: `**Review of #${n} at \`${AUTHORED.slice(0, 8)}\`, by reviewer-${n}: ${word}.**`, createdAt: "2026-10-02T17:50:00Z" });

const ordersOf = (pull: Pr, seed: Seed, extra: Record<string, unknown> = {}) => {
  const world = install(seed, Number(pull.number));
  const orders = decide({ prs: withPatchIds([pull]), readyRows: [], identities: TEST_IDENTITIES, ...extra }) as Order[];
  seed.calls.push(...world.calls.filter((call) => call.startsWith("failingCheckNamesAt ")).map((call) => `/commits/${call.slice("failingCheckNamesAt ".length)}/check-runs`));
  return orders;
};
/**
 * Puts the fake code host in place of GitHub with `seed` in its world, for pull request `number`.
 * @param seed what the fake code host answers each read with
 * @param number the pull request the fake code host holds
 */
function install(seed: Seed, number: number) {
  const host = createFakeCodeHost();
  const { gate, pulls, failures } = host.rowsWorld;
  gate.diffs = new ResolvingDiffs(seed.diffs);
  for (const commit of [AUTHORED, ...MERGES, REBASED]) gate.failingChecks.set(commit, seed.unreadable ? new Error("HTTP 403") : (seed.failing[commit] ?? []));
  pulls.set(number, { number, body: "", headRefName: "b", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "t", comments: [], commits: seed.commits });
  if (seed.refuseAll) for (const operation of ["compareDiffOf", "commitShasOf", "failingCheckNamesAt"]) failures.set(operation, new Error("HTTP 403"));
  substituteCodeHost(host);
  return host.rowsWorld;
}
const awaiting = (orders: Order[]) => orders.filter((o) => o.cause === "draft-awaiting-verdict");

test("#3045 the patch read is declared in GH_READS, which is also what the `no-token` header above names", () => {
  assert.match(GH_READS.conditionalOnUnreviewedGreenPr, /compare\/\{base\}\.\.\.\{head\}/);
});

test("#3045 the patch id ignores where the change sits and reads what it changes", () => {
  const base = patchIdOfDiff(PATCH_A());
  assert.match(String(base), /^[0-9a-f]{64}$/);
  assert.equal(patchIdOfDiff(PATCH_A("-90,3 +95,3", "a neighbour's edit moved the context")), base,
    "hunk line numbers and context are what a merge from main changes");
  assert.equal(patchIdOfDiff(PATCH_A().replace("1111111..2222222", "3333333..4444444")), base, "blob ids are not the change");
  assert.notEqual(patchIdOfDiff(PATCH_B), base, "THE CONTROL: a line of the PR's own that changed is a different patch");
  assert.notEqual(patchIdOfDiff(PATCH_A().replaceAll("src/f.txt", "src/g.txt")), base, "the file touched is part of the change");
  assert.equal(patchIdOfDiff(undefined), null, "not text is `could not read`, never the empty patch");
  assert.equal(typeof patchIdOfDiff(""), "string", "an empty diff is a real patch (head equal to base)");
});

test("#3045 (1) a verdict at an older head STANDS when the patch is equal, and does not when it is not", () => {
  const answered = pr(3033, MERGES[0], { comments: [verdictAt(3033, "convinced")] });
  const sameWork = fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_A("-40,3 +41,3", "main moved") });
  assert.deepEqual(awaiting(ordersOf(answered, sameWork)), [], "the same patch at a later head: the verdict stands");
  const changed = fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_B });
  assert.equal(awaiting(ordersOf(answered, changed)).length, 1, "a changed patch is new work and is ordered");
});

test("#3045 (1) `MERGE_FROM_MAIN` and `isMergeFromMain` are DELETED, not kept as a fast path", () => {
  const directory = fileURLToPath(new URL("../..", import.meta.url));
  const ban = /\bisMergeFromMain\b|\bMERGE_FROM_MAIN\b|\breviewChainOf\b/;
  assert.ok(ban.test("const MERGE_FROM_MAIN = /x/; function isMergeFromMain(c) {} reviewChainOf(pr)"));
  const files = [join(directory, "work-gate.ts"), join(directory, "work-gate", "pr-orders.ts"), join(directory, "review/review-verdict.ts")];
  assert.equal(files.length, 3);
  for (const file of files) assert.ok(!ban.test(readFileSync(file, "utf8").replaceAll(/^\s*(\/\/|\*|\/\*\*).*$/gm, "")), `${file} still names the headline test`);
});

/**
 * Run a PR through ticks two minutes apart, through the wake ledger's own functions, and report what it would have written.
 * @param steps each tick's pull request, with the seed it is read through, in order
 */
function runTicks(steps: TickStep[]): Delivery {
  const directory = mkdtempSync(join(tmpdir(), "patch-ledger-"));
  try {
    return replayTicks(directory, steps);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function replayTicks(directory: string, steps: TickStep[]): Delivery {
  const ledger = join(directory, "ledger");
  const emitted = join(directory, "emitted");
  const start = Date.parse("2026-10-02T17:46:00Z");
  for (const [stepIndex, step] of steps.entries()) replayStep({ pull: step.pr, seed: step.seed, at: start + stepIndex * 2 * 60 * 1000, ledger, emitted });
  return deliveryOf(readFileSync(ledger, "utf8"));
}

function replayStep({ pull, seed, at, ledger, emitted }: LedgerStep) {
  const orders = awaiting(ordersOf(pull, seed));
  const todo = undelivered(orders, readLedger(ledger, { read: readFileSync, now: at }));
  const endedKeys = endedRuns(orders.map((o) => o.causeKey), emitted);
  for (const key of endedKeys) appendFileSync(ledger, `${at}\t${RESET}\t${key}\n`);
  for (const o of todo) appendFileSync(ledger, ledgerLine(at, o.causeKey, { recipient: o.session }));
}

function deliveryOf(text: string): Delivery {
  const lines = text.split("\n").filter((line) => line !== "");
  return { delivered: lines.filter((line) => !line.includes(`\t${RESET}\t`)).length, resets: lines.filter((line) => line.includes(`\t${RESET}\t`)).length,
    keys: [...new Set(lines.filter((line) => !line.includes(`\t${RESET}\t`)).map((line) => line.split("\t", 2)[1]))] };
}

/**
 * One authored commit, then four merges from main, each pushed (checks pending) and then settled: nine ticks, 16 minutes.
 * @param gh builds the seed for the commits the pull request holds at a tick
 */
function sequenceOf(gh: SeedFor) {
  const steps = [{ pr: pr(3033, AUTHORED, { isDraft: true }), seed: gh([AUTHORED]) }];
  for (const [mergeIndex, head] of MERGES.entries()) {
    const chain = [AUTHORED, ...MERGES.slice(0, mergeIndex + 1)];
    steps.push({ pr: pr(3033, head, { isDraft: true, statusCheckRollup: PENDING }), seed: gh(chain) }, { pr: pr(3033, head, { isDraft: true }), seed: gh(chain) });
  }
  return steps;
}

test("#3045 (2) #3033's shape yields exactly ONE order across the whole sequence, and no RESET", () => {
  assert.ok(9 * 2 * 60 * 1000 < WAKE_TTL_MS, "the sequence is shorter than the ledger's window, so a second delivery can only be a re-arm");
  const diffs: Record<string, string> = { [AUTHORED]: PATCH_A() };
  for (const [i, head] of MERGES.entries()) { diffs[head] = PATCH_A(`-${40 + i},3 +${41 + i},3`, `main moved ${i}`); }
  const result = runTicks(sequenceOf((commits) => fakeGh(diffs, { commits })));
  const patchKey = patchIdOfDiff(PATCH_A())?.slice(0, 8);
  assert.equal(result.delivered, 1, `ONE draft-awaiting-verdict order, not one per merge: ${JSON.stringify(result.keys)}`);
  assert.equal(result.resets, 0, "the cause never vanished while CI re-ran, so no RESET re-armed it");
  assert.match(result.keys[0], new RegExp(`/pr-3033/${patchKey}$`), "keyed on the patch id, not a head");
});

test("#3045 (2) CONTROL: with the patch UNREAD the same sequence re-arms, so the test can see the defect", () => {
  const result = runTicks(sequenceOf(() => refusingGh));
  assert.ok(result.resets > 0, "the cause vanished while checks ran and a RESET was written");
  assert.ok(result.delivered > 1, `the order came back for work that did not change: ${result.delivered} deliveries`);
});

test("#3045 (2) CONTROL: a merge whose resolution CHANGED the patch is new work and keys a new order", () => {
  const diffs: Record<string, string> = { [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_B };
  const result = runTicks([
    { pr: pr(3033, AUTHORED, { isDraft: true }), seed: fakeGh(diffs, { commits: [AUTHORED] }) },
    { pr: pr(3033, MERGES[0], { isDraft: true, statusCheckRollup: PENDING }), seed: fakeGh(diffs, { commits: [AUTHORED, MERGES[0]] }) },
    { pr: pr(3033, MERGES[0], { isDraft: true }), seed: fakeGh(diffs, { commits: [AUTHORED, MERGES[0]] }) },
  ]);
  assert.equal(result.keys.length, 2, "two patches, two keys");
});

const running = (head: string, extra: Pr = {}) => pr(3033, head, { isDraft: true, statusCheckRollup: PENDING, ...extra });

test("#3045 (2) a head whose checks are RUNNING is kept in the question only when it adds no work, and never earns a verdict's follow-up", () => {
  const chain = [AUTHORED, MERGES[0]];
  const intact = fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_A("-9,3 +9,3") }, { commits: chain });
  const runningHead = running(MERGES[0]);
  assert.equal(awaiting(ordersOf(runningHead, intact)).length, 1,
    "the positive control: an update-branch head with the patch intact stays asked");
  const changed = fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_B }, { commits: chain });
  assert.deepEqual(awaiting(ordersOf(runningHead, changed)), [],
    "a running head that CHANGED the patch is new work whose checks have not settled: nobody is asked yet");
  assert.deepEqual(awaiting(ordersOf(runningHead, refusingGh)), [], "an unread patch is not an equal one");
  const answered = running(MERGES[0], { comments: [verdictAt(3033, "convinced")] });
  const orders = ordersOf(answered, intact);
  assert.deepEqual(orders.map((o) => o.cause), [], "settled checks are what a ready-flip waits for");
  const settled = { ...answered, statusCheckRollup: GREEN };
  assert.deepEqual(ordersOf(settled, intact).map((o) => o.cause),
    ["draft-convinced-not-ready"], "THE CONTROL: the same pull request with checks settled does reach the ready-flip");
});

test("#3045 (3a) a merge from main whose conflict resolution CHANGES the patch orders a review", () => {
  const chain = [AUTHORED, MERGES[0]];
  const head = pr(3033, MERGES[0], { comments: [verdictAt(3033, "convinced")] });
  const changed = fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_B }, { commits: chain });
  const orders = awaiting(ordersOf(head, changed));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].session, "reviewer-3033");
  const intact = fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_A("-9,3 +9,3") }, { commits: chain });
  assert.deepEqual(awaiting(ordersOf(head, intact)), [],
    "the same merge with the patch intact orders none (the contrast that makes the line above a finding)");
});

test("#3045 (3b) a commit authored on top of the reviewed head orders a review", () => {
  const head = pr(3033, MERGES[1], { comments: [verdictAt(3033, "convinced")] });
  const diffs = { [AUTHORED]: PATCH_A(), [MERGES[1]]: diffOf("a line the author added after the review") };
  const amended = fakeGh(diffs, { commits: [AUTHORED, MERGES[1]] });
  assert.equal(awaiting(ordersOf(head, amended)).length, 1);
});

test("#3045 (3c) a rebased head with the identical patch orders none", () => {
  const rebased = pr(3033, REBASED, { comments: [verdictAt(3033, "convinced")] });
  const same = fakeGh({ [AUTHORED]: PATCH_A(), [REBASED]: PATCH_A("-77,3 +80,3", "rebased onto a newer main") }, { commits: [REBASED] });
  assert.deepEqual(awaiting(ordersOf(rebased, same)), []);
  const changed = fakeGh({ [AUTHORED]: PATCH_A(), [REBASED]: PATCH_B }, { commits: [REBASED] });
  assert.equal(awaiting(ordersOf(rebased, changed)).length, 1);
});

const refused = (head: string) => ({ ...pr(2049, head), reviewDecision: "CHANGES_REQUESTED",
  statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
  labels: [{ name: "session:worker-4" }], comments: [verdictAt(2049, "not convinced")],
  reviews: [{ state: "CHANGES_REQUESTED", commit: { oid: AUTHORED } }] });
const blockedOrder = (pull: Pr, seed: Seed) => {
  const order = ordersOf(pull, seed, { required: ["gate"] }).find((o) => o.cause === "pr-review-blocked");
  assert.ok(order, "the refusal reaches its author");
  return order;
};
const blockedPrompt = (pull: Pr, seed: Seed) => {
  const order = blockedOrder(pull, seed);
  assert.equal(order.session, "worker-4");
  return order.prompt;
};

test("#3045 (4) `refusedPrompt` stops asking for a fresh look when the patch is unchanged since the refusal", () => {
  const prompt = blockedPrompt(refused(MERGES[0]), fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_A("-50,3 +52,3") }));
  assert.match(prompt, /the refusal stands at the same work/);
  assert.match(prompt, /a re-ask of `reviewer-2049` is not owed/);
  assert.doesNotMatch(prompt, /for a fresh look/, "the re-ask sentence is gone when there is no new work to look at");
});

test("#3045 (4) CONTROL: a refusal at an older head with a CHANGED patch still carries the re-ask sentence", () => {
  const prompt = blockedPrompt(refused(MERGES[0]), fakeGh({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_B }));
  assert.match(prompt, /ask `reviewer-2049` for a fresh look at the head/);
  assert.doesNotMatch(prompt, /not owed/);
  assert.match(blockedPrompt(refused(MERGES[0]), refusingGh), /for a fresh look/);
});

/**
 * `fakeGh` that also answers the check-runs read: the failing names by commit. `calls` logs every read.
 * @param failing the names of the failing checks at each commit
 * @param options the check-runs read's options
 * @param options.calls the list each check-runs read is logged into
 * @param options.unreadable the check-runs read is refused when true
 */
function fakeGhWithChecks(failing: Record<string, string[]>, { calls = [], unreadable = false }: ChecksOptions = {}): Seed {
  return seedOf({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_A("-40,3 +41,3", "main moved") }, { failing, calls, unreadable });
}
const RED_AT_AUTHORED = { [AUTHORED]: ["ts / run", "gate"] };

/**
 * A dependency PR with no labels, refused by a review (not a comment) at the older head.
 * @param options the pull request's head commit, the review and the refusal
 * @param options.head the pull request's head commit
 * @param options.state the review's state, `CHANGES_REQUESTED` by default
 * @param options.word the verdict word in the refusal's body, `not convinced` by default
 * @param options.extra fields set over the pull request's defaults
 */
const dependabot = ({ head, state = "CHANGES_REQUESTED", word = "not convinced", extra = {} }: DependabotOptions): Pr => pr(3154, head, {
  author: { login: "dependabot[bot]" }, labels: [], comments: [], reviewDecision: state,
  reviews: [{ state, commit: { oid: AUTHORED }, submittedAt: "2026-10-03T10:02:16Z", body: `**Review of #3154 at \`${AUTHORED.slice(0, 8)}\`, by reviewer-3154: ${word}.**` }],
  ...extra,
});
const causes = (orders: Order[]) => orders.map((o) => o.cause);

test("#3199 (2) POSITIVE: the refusal posted for a failing check, equal patch, green head: the reviewer seat is ordered and no rework is assigned", () => {
  const orders = ordersOf(dependabot({ head: MERGES[0] }), fakeGhWithChecks(RED_AT_AUTHORED));
  assert.equal(awaiting(orders).length, 1, "the PR is offered to its reviewer seat for a fresh look");
  assert.equal(awaiting(orders)[0].session, "reviewer-3154");
  assert.ok(!causes(orders).includes("verdict-not-convinced"), "no order says the verdict stands");
  for (const o of orders) assert.doesNotMatch(o.prompt, /rework is yours/, `${o.cause} tells nobody the rework is theirs`);
});

test("#3199 (5b) NEGATIVE: the refused commit's checks were all green (the #3033 shape): the refusal STANDS and there is no fresh look", () => {
  const orders = ordersOf(dependabot({ head: MERGES[0] }), fakeGhWithChecks({}));
  assert.deepEqual(awaiting(orders), []);
  assert.ok(causes(orders).includes("verdict-not-convinced"));
});

test("#3199 (5c) NEGATIVE: the head still fails a check: the refusal STANDS", () => {
  const orders = ordersOf(dependabot({ head: MERGES[0] }), fakeGhWithChecks({ ...RED_AT_AUTHORED, [MERGES[0]]: ["ts / run"] }));
  assert.deepEqual(awaiting(orders), []);
  assert.ok(causes(orders).includes("verdict-not-convinced"));
});

test("#3199 (5d) NEGATIVE: the earlier verdict was an APPROVAL, however red the older commit: it stands, and no check is even read", () => {
  const calls: string[] = [];
  const approved = dependabot({ head: MERGES[0], state: "APPROVED", word: "convinced" });
  const orders = ordersOf(approved, fakeGhWithChecks(RED_AT_AUTHORED, { calls }));
  assert.deepEqual(awaiting(orders), []);
  assert.deepEqual(calls, []);
});

test("#3199 (5e) NEGATIVE: a check-runs read that fails is not a green check: the refusal STANDS", () => {
  const calls: string[] = [];
  const orders = ordersOf(dependabot({ head: MERGES[0] }), fakeGhWithChecks(RED_AT_AUTHORED, { calls, unreadable: true }));
  assert.deepEqual(awaiting(orders), []);
  assert.ok(causes(orders).includes("verdict-not-convinced"));
  assert.ok(calls.length > 0, "the read WAS attempted: the standing refusal is the failure's doing and not an unread branch");
});

test("#3199 (3) the fresh verdict at the head is what stands afterwards, so the order stops once the reviewer has answered", () => {
  const answered = dependabot({ head: MERGES[0], state: "CHANGES_REQUESTED", word: "not convinced", extra: {
    reviews: [
      { state: "CHANGES_REQUESTED", commit: { oid: AUTHORED }, submittedAt: "2026-10-03T10:02:16Z", body: `**Review of #3154 at \`${AUTHORED.slice(0, 8)}\`, by reviewer-3154: not convinced.**` },
      { state: "APPROVED", commit: { oid: MERGES[0] }, submittedAt: "2026-10-03T11:04:23Z", body: `**Review of #3154 at \`${MERGES[0].slice(0, 8)}\`, by reviewer-3154: convinced.**` },
    ],
  } });
  const orders = ordersOf(answered, fakeGhWithChecks(RED_AT_AUTHORED));
  assert.deepEqual(awaiting(orders), []);
  assert.ok(!causes(orders).includes("verdict-not-convinced"));
});

test("#3199 (4) cost: only an equal-patch refusal reads check runs, one per commit compared, and the head only after a failure was found", () => {
  const read = (pull: Pr, failing: Record<string, string[]>) => {
    const calls: string[] = [];
    ordersOf(pull, fakeGhWithChecks(failing, { calls }));
    return calls;
  };
  const answeredHead = pr(3033, MERGES[0], { comments: [verdictAt(3033, "convinced")] });
  assert.deepEqual(read(answeredHead, RED_AT_AUTHORED), [], "a verdict that is not a refusal");
  assert.deepEqual(read(pr(3033, MERGES[0]), RED_AT_AUTHORED), [], "no verdict at all: the common path adds no call");
  const changedReads: string[] = [];
  ordersOf(dependabot({ head: MERGES[0] }), seedOf({ [AUTHORED]: PATCH_A(), [MERGES[0]]: PATCH_B }, { calls: changedReads }));
  assert.deepEqual(changedReads, [], "a CHANGED patch reads no check run");
  const lifted = read(dependabot({ head: MERGES[0] }), RED_AT_AUTHORED);
  assert.equal(lifted.length, 2, "the refused commit and the head, though the commit is named twice (its full oid and the opener's abbreviation)");
  assert.ok(lifted[0].includes(AUTHORED) && lifted[1].includes(MERGES[0]));
  assert.equal(read(dependabot({ head: MERGES[0] }), {}).length, 1, "an all-green refused commit: the head is not read");
});

test("#3199 (2) `pr-review-blocked`: a lifted refusal never says the rework is the author's, for a labelled PR or the unlabelled set", () => {
  const owned = { ...refused(MERGES[0]), statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }] };
  const ownedPrompt = blockedPrompt(owned, fakeGhWithChecks(RED_AT_AUTHORED));
  assert.match(ownedPrompt, /what it refused was not in this patch, so there is no rework to do/);
  assert.match(ownedPrompt, /ask `reviewer-2049` for a fresh look at the head/);
  assert.doesNotMatch(ownedPrompt, /the rework is yours/);
  assert.match(blockedPrompt(owned, fakeGhWithChecks({})), /the refusal stands at the same work/);
  const unowned = { ...owned, labels: [] };
  const setOrder = blockedOrder(unowned, fakeGhWithChecks(RED_AT_AUTHORED));
  assert.match(setOrder.prompt, /\[LIFTED: posted while a check failed/);
  const kept = blockedOrder(unowned, fakeGhWithChecks({}));
  assert.doesNotMatch(kept.prompt, /LIFTED/, "THE CONTROL: no lift, no note");
});

test("#3199 the check-run read is declared in GH_READS", () => {
  assert.match(GH_READS.conditionalOnEqualPatchRefusal, /commits\/\{sha\}\/check-runs/);
});
