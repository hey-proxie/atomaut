// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, git and the clock are all injected fakes; nothing is spawned and no push leaves the machine
import { test } from "node:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { ACCESS_EVIDENCE_SENTENCE, ESCALATION_RULE } from "../decisions/escalation.ts";
import { gitErrorText, isAccessRefusal, isPullQueuedRefusal, pullSettledPrompt, PUSH_ERROR_CHARS, PUSH_TRIES, isLostPushClaim } from "./pool-push-check.ts";
import { logOf } from "../queue/run-log.ts";
import { ticketDirectory, ticketFolder } from "../ticket-source/ticket-paths.ts";
import { briefText } from "../worker-files/worker-files.ts";
import { mergedPullOf, openPullOf } from "../repo-holds/merged-pull.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { HandedBackOutcome } from "./plan-attach.types.ts";
import type { FakeHead, GitCall, HandBackOptions, PushScript } from "./pool-push-check.types.ts";
import assert from "node:assert/strict";

const KEY = "NBF-1";
const OLDER_THAN_THE_FIXTURE_CLOCK = 0;
const REPO = "nbl-ui-netbox";
const CLAIM = { kind: "needs-human", escalation: "access", reason: "The workers lost push access to a11ign/announcement-emulator: git push got a 403 and gh api repos/a11ign/announcement-emulator returns permissions.push=false." };
const REMOTE = "remote: Permission to a11ign/announcement-emulator.git denied to the-workers[bot].\nfatal: unable to access 'https://github.com/a11ign/announcement-emulator.git/': The requested URL returned error: 403";
const accessOutcome = (reason: string): Outcome => ({ kind: "needs-human", escalation: "access", reason });
const failedGit = (message: string, stderr: string): Error => Object.assign(new Error(message), { stderr });
const settled = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/**
 * NBF-1's run with a checkout of `REPO`, whose worker ends `needs-human` on `options.outcome`, over a git that pushes as `options.push` says.
 * With `options.promptAsync`, a prompt goes to it through the async seam; everything else herdr is asked is the fixture's.
 * The fixture's clock is a stand-in older than the outcome file, so a second pass reads the file as the worker's newer outcome and checks again.
 * @param options how the run's checkout, branch, git and outcome are set up
 * @param options.push answers the nth push, from 1: undefined takes it, a string refuses it with those words
 * @param options.outcome the outcome file the worker writes
 * @param options.checkout whether the worker has a checkout of the repository
 * @param options.branch the branch the checkout is on, by default the ticket's own
 * @param options.broken the error git gives when the checkout's branch cannot be read
 * @param options.promptAsync answers a prompt through the async seam
 */
async function handedBack({ push, outcome = CLAIM, checkout = true, branch, broken, promptAsync }: HandBackOptions = {}) {
  const made = poolFixture({ keys: [KEY], max: 1 });
  const fake = pushingGit(push);
  const herdrAsync: PoolDependencies["herdrAsync"] = async (arguments_) => (promptAsync !== undefined && arguments_.includes("prompt") ? promptAsync(arguments_) : made.herdr.run(arguments_));
  const pool = made.restart({ git: fake.git, ...(promptAsync === undefined ? {} : { herdrAsync }) });
  fake.head.branch = branch ?? made.entry(KEY).ticket.branch;
  fake.head.broken = broken;
  await pool.tick();
  made.status.set(herdrName(KEY), "working");
  await pool.tick();
  if (checkout) {
    mkdirSync(join(ticketFolder(made.settings, KEY), REPO), { recursive: true });
    writeFileSync(join(ticketFolder(made.settings, KEY), REPO, ".git"), "gitdir: elsewhere\n");
  }
  writeFileSync(join(ticketDirectory(made.settings, KEY), "outcome.json"), JSON.stringify(outcome));
  utimesSync(join(ticketDirectory(made.settings, KEY), "outcome.json"), OLDER_THAN_THE_FIXTURE_CLOCK, OLDER_THAN_THE_FIXTURE_CLOCK);
  made.status.set(herdrName(KEY), "idle");
  await pool.tick();
  await settled();
  const log = () => logOf(made.store.get(), KEY);
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt"));
  return { ...made, pool, fake, log, prompts };
}

/**
 * A git whose pushes are answered by `push` (the nth push, from 1: undefined takes it, a string refuses it with those words), recording every call.
 * @param push answers the nth push, from 1
 */
function pushingGit(push: PushScript = () => undefined) {
  const calls: GitCall[] = [];
  let pushes = 0;
  const head: FakeHead = { branch: "" };
  const git: Git = async (cwd, arguments_) => {
    calls.push({ cwd, args: arguments_ });
    if (arguments_[0] === "rev-parse") {
      if (head.broken !== undefined) throw Object.assign(new Error("Command failed: git rev-parse"), { stderr: head.broken });
      return `${head.branch}\n`;
    }
    if (arguments_[0] !== "push") return "";
    pushes += 1;
    const refusal = push(pushes);
    if (refusal !== undefined) throw Object.assign(new Error("Command failed: git push"), { stderr: refusal });
    return "";
  };
  return { git, head, calls, pushes: () => calls.filter(({ args }) => args[0] === "push") };
}

test("a hand-back on lost push access whose push the board makes work raises no card: the worker is woken with 'access is fine', the check is logged, and the board pushed the ticket's branch (dry run first)", async () => {
  const run = await handedBack();
  assert.equal(run.entry(KEY).phase, "running", "the run is not ended");
  assert.equal(run.entry(KEY).outcome, undefined, "and holds no hand-back");
  assert.notEqual(runStatus(run.entry(KEY)), "needs-you");
  assert.equal(run.log().some((event) => event.kind === "needs-you" || event.kind === "finished"), false, "no Needs-you event");
  const pushes = run.fake.pushes();
  assert.deepEqual(pushes.map(({ args }) => args), [["push", "--dry-run", "--no-verify", "origin", `HEAD:refs/heads/${run.entry(KEY).ticket.branch}`], ["push", "--no-verify", "origin", `HEAD:refs/heads/${run.entry(KEY).ticket.branch}`]]);
  assert.ok(pushes.every(({ cwd }) => cwd === join(ticketFolder(run.settings, KEY), REPO)), "from the run's own checkout");
  const checks = run.log().filter((event) => event.kind === "push-check");
  assert.deepEqual(checks.map((event) => event.kind === "push-check" ? [event.step, event.detail] : null), [["passed", REPO]]);
  const told = run.prompts();
  assert.equal(told.length, 1, "the worker is woken once");
  assert.match(told[0].at(-1) ?? "", /access is fine, carry on/);
});

test("A11-282: the worker is woken with 'access is fine' through herdrAsync, so the check holds no loop for the prompt, and the card is still not raised", async () => {
  const asked: string[][] = [];
  const run = await handedBack({ promptAsync: async (arguments_) => { asked.push(arguments_); return "{}"; } });
  assert.equal(asked.length, 1, "the worker is woken once, through the async seam");
  assert.match(asked[0].at(-1) ?? "", /access is fine, carry on/);
  assert.equal(run.prompts().length, 0, "and not through the synchronous call that holds the board thread");
  assert.deepEqual([run.entry(KEY).phase, run.entry(KEY).outcome], ["running", undefined], "no card is raised");
  assert.deepEqual(run.log().filter((event) => event.kind === "push-check").map((event) => event.kind === "push-check" ? event.step : null), ["passed"]);
});

test("A11-282: a worker herdr will not wake through the async seam keeps the card, as the synchronous refusal did", async () => {
  const run = await handedBack({ promptAsync: async () => { throw Object.assign(new Error("herdr exited 1"), { stderr: "the pane is busy\n" }); } });
  assert.deepEqual([run.entry(KEY).phase, run.entry(KEY).outcome?.kind], ["finished", "needs-human"]);
  assert.deepEqual(run.log().filter((event) => event.kind === "push-check").map((event) => event.kind === "push-check" ? event.step : null), ["failed"]);
});

test("a hand-back whose first push is refused and whose retry works is also a pass: the pair is tried twice", async () => {
  const run = await handedBack({ push: (n) => (n === 1 ? REMOTE : undefined) });
  assert.equal(run.entry(KEY).phase, "running");
  assert.deepEqual(run.fake.pushes().map(({ args }) => args.includes("--dry-run")), [true, true, false]);
  assert.equal(run.prompts().length, 1);
});

test("a hand-back whose push the board finds refused twice keeps the card, quotes git's error in the reason and the log, and wakes nobody", async () => {
  const run = await handedBack({ push: () => REMOTE });
  const outcome = run.entry(KEY).outcome as HandedBackOutcome;
  assert.deepEqual([run.entry(KEY).phase, outcome.kind, outcome.escalation], ["finished", "needs-human", "access"]);
  assert.match(outcome.reason, /permissions\.push=false/, "the worker's words stay");
  assert.ok(outcome.reason.includes(`${REPO}: ${REMOTE}`), "git's own words, the remote: lines whole, follow");
  assert.equal(runStatus(run.entry(KEY)), "needs-you");
  assert.equal(run.fake.pushes().length, PUSH_TRIES, "the dry run was refused twice and no real push was made");
  const failed = run.log().filter((event) => event.kind === "push-check");
  assert.deepEqual(failed.map((event) => event.kind === "push-check" ? event.step : null), ["failed"]);
  assert.ok(failed.some((event) => event.kind === "push-check" && event.detail.includes("denied to the-workers[bot]") && event.detail.includes("returned error: 403")), "the log holds the error text");
  assert.equal(run.prompts().length, 0);
});

test("a hand-back that is not about pushing, and one from a run with no checkout, are not checked", async () => {
  const money = await handedBack({ outcome: { kind: "needs-human", escalation: "access", reason: "The ticket asks for a paid plan, which needs money." } });
  assert.equal(money.fake.calls.length, 0);
  assert.equal(money.entry(KEY).phase, "finished");
  const bare = await handedBack({ checkout: false });
  assert.equal(bare.fake.calls.length, 0);
  assert.equal(bare.entry(KEY).phase, "finished");
  assert.equal(bare.log().some((event) => event.kind === "push-check"), false);
});

test("a checkout left on another branch holds none of the ticket's work: nothing is pushed from it and the hand-back stands as it was", async () => {
  const run = await handedBack({ branch: "somebody-elses-branch" });
  assert.equal(run.fake.pushes().length, 0);
  assert.equal(run.entry(KEY).phase, "finished");
  assert.equal(run.log().some((event) => event.kind === "push-check"), false);
});

test("a checkout whose branch cannot be read is not skipped: the check fails with git's words, the card stays with them, and the log holds them", async () => {
  const BROKEN = "fatal: not a git repository: /elsewhere";
  const run = await handedBack({ broken: BROKEN });
  const outcome = run.entry(KEY).outcome as HandedBackOutcome;
  assert.deepEqual([run.entry(KEY).phase, outcome.kind, outcome.escalation], ["finished", "needs-human", "access"]);
  assert.ok(outcome.reason.includes(`${REPO}: could not read its branch: ${BROKEN}`));
  const checks = run.log().flatMap((event) => (event.kind === "push-check" ? [event] : []));
  assert.ok(checks.length > 0 && checks.every(({ step }) => step === "failed"), JSON.stringify(checks));
  assert.ok(checks[0].detail.includes(BROKEN));
  assert.equal(run.fake.pushes().length, 0, "nothing was pushed");
  assert.equal(run.prompts().length, 0);
});

test("a hand-back that only mentions a credential or permission in passing is not read as a refused push", () => {
  assert.equal(isLostPushClaim(accessOutcome("I did not push because the commit holds a credential")), false);
  assert.equal(isLostPushClaim(accessOutcome("needs permission to push to the protected branch")), false);
});

test("a worker told access is fine that hands back on it again gets its card: the board wakes it once", async () => {
  const run = await handedBack();
  assert.equal(run.entry(KEY).phase, "running");
  writeFileSync(join(ticketDirectory(run.settings, KEY), "outcome.json"), JSON.stringify({ ...CLAIM, reason: `${CLAIM.reason} Still.` }));
  run.status.set(herdrName(KEY), "idle");
  await new Promise((resolve) => setTimeout(resolve, 20));
  await run.pool.tick();
  await settled();
  assert.equal(run.entry(KEY).phase, "finished");
  assert.equal(run.prompts().length, 1, "no second wake");
  assert.equal(run.fake.pushes().length, 2, "and no second push");
});

test("isLostPushClaim reads an access hand-back about a refused push, and nothing else", () => {
  assert.equal(isLostPushClaim(accessOutcome("git push got a 403")), true);
  assert.equal(isLostPushClaim(accessOutcome("money, access or security — gh api shows permissions.push=false")), true);
  assert.equal(isLostPushClaim(accessOutcome("a push notification service needs a paid plan")), false, "a push that is not refused");
  assert.equal(isLostPushClaim(accessOutcome("the ticket needs a secret for staging")), false);
  assert.equal(isLostPushClaim({ kind: "needs-human", escalation: "outward", reason: "git push got a 403" }), false, "another item");
  assert.equal(isLostPushClaim({ kind: "checked", reason: "git push got a 403" }), false);
});

test("gitErrorText keeps the remote: lines whole and cuts only a very long error", () => {
  assert.equal(gitErrorText(failedGit("Command failed", `${REMOTE}\n`)), REMOTE);
  assert.equal(gitErrorText(new Error("spawn git ENOENT")), "spawn git ENOENT");
  const long = failedGit("x", "remote: x\n".repeat(1000));
  assert.equal(gitErrorText(long).length, PUSH_ERROR_CHARS);
});

test("the role text every worker is briefed with names permissions.push as not evidence, and says to retry a push once and quote the full remote: lines", () => {
  assert.match(ACCESS_EVIDENCE_SENTENCE, /`permissions\.push`[^.]*reads false for every repository under an App installation token, so it is not evidence/);
  assert.match(ACCESS_EVIDENCE_SENTENCE, /Retry a failed push once/);
  assert.match(ACCESS_EVIDENCE_SENTENCE, /full `remote:` lines/);
  assert.ok(ESCALATION_RULE.includes(ACCESS_EVIDENCE_SENTENCE));
  const brief = briefText({ ticket: { key: KEY, title: "t", description: "", url: "https://example.test/NBF-1", labels: [], branch: "nbf-1" } as never, folder: "/f", ticketDir: "/d", attachments: [], clones: {}, worktreeCommand: "wt", prOpenCommand: "pr" });
  assert.ok(brief.includes(ACCESS_EVIDENCE_SENTENCE), "the worker's brief carries it");
});

const QUEUED_REFUSAL = [
  "remote: error: GH006: Protected branch update failed for refs/heads/admin/hey-184-fix.",
  "remote: - A pull request for this branch has been added to a merge queue. Branches that",
  "remote:   are queued for merging cannot be updated. To modify this branch, dequeue the",
  "remote:   associated pull request.",
  " ! [remote rejected]     HEAD -> admin/hey-184-fix (protected branch hook declined)",
].join("\n");

test("HEY-188: GitHub's merge-queue refusal is not an access refusal, though its remote: lines look like one; a real 403 still is", () => {
  assert.equal(isPullQueuedRefusal(QUEUED_REFUSAL), true);
  assert.equal(isAccessRefusal(QUEUED_REFUSAL), false);
  assert.equal(isPullQueuedRefusal(REMOTE), false);
  assert.equal(isAccessRefusal(REMOTE), true);
});

test("HEY-188: pullSettledPrompt names the pull request, says it is queued or merged, and tells the worker to branch from origin/main", () => {
  const ticket = { key: KEY, branch: "admin/nbf-1-x" };
  const queued = pullSettledPrompt("queued", "https://github.com/o/r/pull/9", ticket);
  assert.match(queued, /https:\/\/github\.com\/o\/r\/pull\/9 is in the merge queue/);
  assert.match(queued, /branch from origin\/main/);
  assert.match(queued, /admin\/nbf-1-x-2/);
  assert.match(pullSettledPrompt("merged", undefined, ticket), /^Your pull request has merged/);
});

test("HEY-188: mergedPullOf reads a merged event of the run's log and a merged pullStates entry; openPullOf skips a merged one", () => {
  const made = poolFixture({ keys: [KEY], max: 1 });
  const entry = { ...made.entry(KEY), opened: [{ repo: "o/r", url: "u1" }, { repo: "o/r", url: "u2" }], pullStates: { u1: "merged" as const } };
  assert.equal(mergedPullOf(made.store.get(), entry), "u1");
  assert.equal(openPullOf(entry), "u2");
  const open = { ...entry, pullStates: {} };
  assert.equal(mergedPullOf(made.store.get(), open), undefined);
  const logged = { ...made.store.get(), runLog: { [KEY]: [{ at: 1, kind: "merged" as const, url: "u2" }] } };
  assert.equal(mergedPullOf(logged, open), "u2");
});
