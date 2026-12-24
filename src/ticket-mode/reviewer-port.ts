// @ts-check
// module: the tickets' reviewer, what stays in core -- the gate the reviewer plugin drives, the pool's memory of its reviewers, and how a reviewer's reviews are read
//
// THE ATOMIC REVIEWER IS A PLUGIN (`plugins/atomic-reviewer`, A11-161). Its port -- `start` a reviewer for one pull request at one head, `live`, `close`, `retire` and the rest, which
// start the gate's codex reviewer in the tickets' herdr session -- moved there with its seats, claims and verdict files. What stays here is what the org's own reviewer shares with it and the
// pool needs whichever reviewer runs: THE GATE (`reviewer-gate/`, `reviewer-gate-sync.ts`, `review-trust.ts`, `project-config.ts`, the door path and `host-config.ts`), loaded once and handed to the
// plugin through `deps.reviewing` (`src/plugins/reviewing-helpers.ts`); the pool's own memory of its reviewers (`readReviewerMemory`, `writeReviewerMemory`); and the readers of a reviewer's
// reviews, which the pool and the board's lines use. The reviewer posts as the reviewer App the host declares (`a11ign-reviewer` when it declares none), and its verdict is what the pool reads back to decide whether the worker goes round again.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { repositoryOfClone } from "../declared-clone.ts";
import { reviewVerdict as verdictOfBody, type Verdict } from "../review/review-verdict.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { realExecAsync } from "../plugins/real-seams.ts";
import type { ReviewWord } from "./board-view/pull-review-state.ts";
import type { Review, ReviewState } from "../plugins/contracts/code-host.ts";
import type { ReviewJudge } from "../plugins/manifest.ts";
import type { ReviewBlock, ReviewBrief, ReviewerRef, ReviewerPort, ReviewerSettled, RepostAnswer, PromptAnswer, CloseAnswer, RetireAnswer } from "../plugins/contracts/reviewer.ts";
import { isReviewerStart, type ReviewerStart } from "./reviewer-restarts.ts";
import type { ReviewerApp } from "./reviewer-gate/reviewer-environment.ts";

// THE PORT IS THE REVIEWER CONTRACT'S (`src/plugins/contracts/reviewer.ts`, A11-158); its types are re-exported here, so no caller changes.
export type { ReviewState, ReviewerRef, ReviewerPort, ReviewerSettled, RepostAnswer, PromptAnswer, CloseAnswer, RetireAnswer };

/**
 * The gate's modules, as core uses them in full: its reviewer, its trust rules, its verdict prompt, and the org's declaration. The reviewer plugin is handed them as `ReviewerGate`
 * (`plugins/manifest.ts`), the part of each it calls, with a signature of its own; `reviewing-helpers.ts` is where the two are held to each other.
 */
type ReviewerGate = {
  wake: typeof import("../reviewer/reviewer-gate-sync.ts") & typeof import("./reviewer-gate/reviewer-start-async.ts") & typeof import("./reviewer-gate/reviewer-environment.ts") & typeof import("./reviewer-gate/reviewer-workspaces.ts");
  trust: typeof import("../review/review-trust.ts") & Pick<typeof import("./reviewer-gate/reviewer-start-async.ts"), "runDoorAsync">; config: typeof import("../project-config.ts");
  identity: typeof import("../project-identity.ts"); orders: typeof import("./reviewer-gate/verdict-orders.ts"); doorPath: typeof import("../reviewer/reviewer-door-path.ts"); host: typeof import("../host-config.ts");
};

/** What `loadReviewerGate` found: the modules, or the refusal that keeps them from loading on this host. Null until it has run. */
let gate: { ok: true; modules: ReviewerGate } | { ok: false; refusal: unknown } | null = null;

/**
 * Loads the gate's modules. Importing them names the declaration the org's `primary` makes, so a host with no `primary` cannot load them, and the
 * refusal is KEPT rather than thrown: `reviewerRefusal` says it. Nothing loads them at import, so a machine that starts no reviewer never does. The
 * instance calls this when a reviewer plugin is active or reviews are required (`server.ts`), before it makes its pool; the reviewer plugin's `load()` calls it too.
 */
export async function loadReviewerGate(): Promise<void> {
  if (gate !== null) return;
  // The host file's module is read only once the gate's own modules have loaded: it is one of them (`reviewer-environment` imports it), so
  // it is already loaded then, and a host with no `primary` keeps the refusal the declaration names, not this one.
  gate = await importReviewerGate().then(
    (modules) => ({ ok: true as const, modules }),
    (refusal: unknown) => ({ ok: false as const, refusal }),
  );
  if (gate.ok) {
    takeReviewerApp(gate.modules.wake.reviewerAppOf());
    takeWorkersLogin(gate.modules.trust.workersAppLogin());
  }
}

/** The gate's modules, or a throw of why this host cannot have them. */
async function importReviewerGate(): Promise<ReviewerGate> {
  const [[sync, startAsync, environment, workspaces], [trust, config, identity, orders, doorPath], declarations] = await Promise.all([importSteps(), importReadings(), import("./reviewer-gate/gate-declarations.ts")]);
  declarations.refuseUnreadableRoles();
  return { wake: { ...sync, ...startAsync, ...environment, ...workspaces }, trust: { ...trust, runDoorAsync: startAsync.runDoorAsync }, config, identity, orders, doorPath, host: await import("../host-config.ts") };
}

/** The modules of a reviewer's start and end, which `ReviewerGate.wake` is made of. */
function importSteps() {
  return Promise.all([
    import("../reviewer/reviewer-gate-sync.ts"),
    import("./reviewer-gate/reviewer-start-async.ts"),
    import("./reviewer-gate/reviewer-environment.ts"),
    import("./reviewer-gate/reviewer-workspaces.ts"),
  ]);
}

/** The modules the gate reads a project and a pull request through. */
function importReadings() {
  return Promise.all([
    import("../review/review-trust.ts"),
    import("../project-config.ts"),
    import("../project-identity.ts"),
    import("./reviewer-gate/verdict-orders.ts"),
    import("../reviewer/reviewer-door-path.ts"),
  ]);
}

/** Why the gate does not load on this host, or null when it does. A machine that asks for reviewers starts none while this is set. Needs `loadReviewerGate` first. */
export function reviewerRefusal(): string | null {
  if (gate === null) throw new Error("the gate is not loaded: loadReviewerGate runs before a pool with reviewers is made");
  if (gate.ok) return null;
  const { refusal } = gate;
  return refusal instanceof Error ? refusal.message.split("\n")[0] : String(refusal);
}

/** The account the gate's reviewer posts as on a host that declares no reviewer App. */
export const REVIEWER_LOGIN = "a11ign-reviewer";

/** The account of this host's reviewer, as {@link takeReviewerApp} last took it. */
let declaredLogin = REVIEWER_LOGIN;

/**
 * Takes the reviewer's account from the App the host declares (HEY-100): its slug, else {@link REVIEWER_LOGIN}. `loadReviewerGate` takes the host's own; a test takes another.
 *
 * @param declared what the host declares of the reviewer's App
 */
export function takeReviewerApp(declared: ReviewerApp): void {
  declaredLogin = ("app" in declared ? declared.app?.slug : undefined) ?? REVIEWER_LOGIN;
}

/** The account the workers' App writes as on this host, as {@link takeWorkersLogin} last took it: null on a host whose workers are user accounts. */
let workersLogin: string | null = null;

/**
 * Takes the workers' account from the App the host declares (HEY-245). The board runs as the scheduler's account, so a reply a worker wrote as its own App is not the board's, and `replyAuthorsOf` has to name it.
 *
 * @param login `<slug>[bot]`, or null when the host declares no workers App
 */
export function takeWorkersLogin(login: string | null): void {
  workersLogin = login;
}

/** The account the gate's reviewer posts as here. Its reviews are the reviewer's, never the feedback a worker answers. */
export const reviewerLogin = (): string => declaredLogin;

/** The account name of `login`, under either spelling GitHub gives an App's: `<slug>[bot]` and `app/<slug>`. */
export const accountNameOf = (login: string): string => login.toLowerCase().replace(/^app\//, "").replace(/\[bot\]$/, "");

/** Whether `login` is the reviewer's account, however GitHub spells it. PURE but for the account taken. */
export const isReviewerAuthor = (login: string): boolean => accountNameOf(login) === accountNameOf(declaredLogin);

/**
 * The accounts whose reply to a block counts as one (A11-156): the board's own account, which is the run's worker, and the logins the org declares for its people (`declaredIdentities` of
 * `review-trust.ts`, the same line that decides whether a pull request is the org's own), and the workers' App when the host declares one (HEY-245: the board's account is the scheduler's, not the worker's). The reviewer's own account never counts, and a bot the declaration names only by pattern does not: the
 * reply's text goes into a reviewer's prompt, and the org's repositories take comments from anyone. THROWS the gate's refusal when the gate does not load.
 */
export function replyAuthorsOf(ownLogin: string): string[] {
  const { exact } = reviewerGate().trust.declaredIdentities();
  return [...new Set([ownLogin, ...exact, ...(workersLogin === null ? [] : [workersLogin])])].filter((login) => !isReviewerAuthor(login));
}

/** Whether `login` is the account of the workers' App, however GitHub spells it: false on a host that declares none. PURE but for the account taken. */
export const isWorkersAuthor = (login: string): boolean => workersLogin !== null && accountNameOf(login) === accountNameOf(workersLogin);

/** The gate's modules, once `loadReviewerGate` has read them (the reviewer plugin is handed them through `deps.reviewing`). Throws the refusal when they do not load on this host. */
export function reviewerGate(): ReviewerGate {
  if (gate === null) throw new Error("the gate is not loaded: loadReviewerGate runs first");
  if (!gate.ok) throw gate.refusal;
  return gate.modules;
}

/** The host's checkouts by repository name (`host.json`'s `clones`), which carry no owner: a name is one of this org's repositories. */
type Clones = Readonly<Record<string, string>>;

/**
 * How the gate judges a pull request the code host plugin reads for the reviewer (A11-160): the fields it reads by, whether its author is the org's own, and whether its checks have
 * settled green, the required ones only (A11-175). THROWS the gate's refusal when the gate does not load (`reviewerRefusal`), so a read that needs it refuses before it asks GitHub anything.
 */
export function gateReviewJudge(): ReviewJudge {
  const { trust, orders } = reviewerGate();
  const declared = trust.declaredIdentities();
  return { fields: orders.REVIEW_PULL_FIELDS, trustOf: (pr) => trust.reviewTrustOf(pr, declared), settledOf: (pr, required) => orders.settledGreenOf(pr, required), unrequiredRedOf: (pr, required) => orders.unrequiredRedOf(pr, required) };
}

/** The newest review the reviewer posted on `head`, whatever its state, or undefined when it has posted none there. */
export const newestReviewOn = (reviews: readonly Review[], head: string): Review | undefined =>
  reviews.filter((r) => isReviewerAuthor(r.author) && r.commit === head).sort((a, b) => b.at - a.at)[0];

/**
 * The reviewer's verdict on `head`: the newest review it posted on that commit, `convinced` for an approval and `not-convinced` for requested
 * changes, or `needs-decision` while {@link decisionVerdict} stands; null while it has not posted one. A review on an earlier head says nothing about this one.
 */
export function reviewVerdict(reviews: readonly Review[], head: string): Verdict | null {
  if (decisionVerdict(reviews, head) !== null) return "needs-decision";
  const newest = newestReviewOn(reviews, head);
  if (newest === undefined) return null;
  return newest.state === "APPROVED" ? "convinced" : newest.state === "CHANGES_REQUESTED" ? "not-convinced" : null;
}

/**
 * The reviewer's standing `needs a decision` verdict on `head` among `reviews` (HEY-82): its newest such review there, else null. An approval or requested changes posted after it take its place; any other comment does not. PURE.
 */
export function decisionVerdict(reviews: readonly Review[], head: string): Review | null {
  const ruling = reviews.filter((r) => r.commit === head && isReviewerAuthor(r.author) && (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED" || asksForDecision(r))).sort((a, b) => b.at - a.at)[0];
  return ruling !== undefined && asksForDecision(ruling) ? ruling : null;
}

/** Whether `review` is the reviewer's `needs a decision` verdict (HEY-82): GitHub has no fourth review event, so the door posts it as a comment and only its opening line tells it from another. PURE. */
const asksForDecision = (review: Review): boolean => isReviewerAuthor(review.author) && review.state === "COMMENTED" && verdictOfBody(review.body ?? "").verdict === "needs-decision";

/** The review of the reviewer's on `head`, among `reviews`, that something new with no commit may answer: its block ({@link standingBlock}), or its `needs a decision` ({@link decisionVerdict}), else null. PURE. */
export const answerableReview = (reviews: readonly Review[], head: string): Review | null => standingBlock(reviews, head) ?? decisionVerdict(reviews, head);

/**
 * The reviewer's block on `head`: its newest review there when that review asked for changes, else null (A11-156). A reply to a review that is not the newest answers nothing, so only the
 * newest counts, and only when it is a block: a head the reviewer approved has no block to answer.
 */
export function standingBlock(reviews: readonly Review[], head: string): Review | null {
  const newest = newestReviewOn(reviews, head);
  return newest?.state === "CHANGES_REQUESTED" ? newest : null;
}

/**
 * The reviewer's block at an earlier commit than `head`, which has no review of its own posted (HEY-250): its newest of `reviews` that is not a comment, when that one asked for changes. A head rebased with an equal patch keeps the block there, since the
 * verdict door refuses a second review of the same patch. Null once a review is posted at `head`, or when the newest one is an approval or a dismissal. PURE.
 */
export function earlierBlock(reviews: readonly Review[], head: string): Review | null {
  if (reviewPostedAt(reviews, head)) return null;
  const newest = reviews.filter((r) => isReviewerAuthor(r.author) && r.state !== "COMMENTED").sort((a, b) => b.at - a.at)[0];
  return newest?.state === "CHANGES_REQUESTED" ? newest : null;
}

/** Whether the reviewer has posted, among `reviews`, one on `head` at `since` (epoch ms) or after, in any state {@link reviewPostedAt} counts: what a re-review, whose head carries the review it answers, is judged by (HEY-145). PURE. */
export const reviewPostedSince = (reviews: readonly Review[], head: string, since: number): boolean => reviewPostedAt(reviews.filter((review) => review.at >= since), head);

/**
 * Whether the reviewer has a review on `head` that was posted, in any state the door posts, including one a person dismissed (A11-83). A dismissed
 * review is one the reviewer posted: re-posting its verdict would undo the dismissal, so the verdict is not unposted. A review on an earlier head says
 * nothing about this one.
 */
export function reviewPostedAt(reviews: readonly Review[], head: string): boolean {
  return reviews.some((r) => isReviewerAuthor(r.author) && r.commit === head && (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED" || r.state === "DISMISSED" || asksForDecision(r)));
}

/** Whether a re-review of the head may yet answer `verdict`: a block, or a `needs a decision` (HEY-82). An approval ends it. PURE. */
export const mayBeAnswered = (verdict: Verdict | null): boolean => verdict === "not-convinced" || verdict === "needs-decision";

/** The words a reviewer's review states read as on the board (A11-119). A review in any other state is no verdict. */
const REVIEW_WORDS: Readonly<Record<string, ReviewWord>> = { APPROVED: "approved", CHANGES_REQUESTED: "changes requested", DISMISSED: "dismissed" };

/** The word of the reviewer's newest review on `head`, or null while it has posted none there (A11-119). */
export function reviewWordAt(reviews: readonly Review[], head: string): ReviewWord | null {
  return reviewWordOf(reviews, (r) => r.commit === head)?.word ?? null;
}

/** The newest review the reviewer posted that `keep` accepts, as its head and its word, or null when there is none. */
function reviewWordOf(reviews: readonly Review[], keep: (review: Review) => boolean): Readonly<{ head: string; word: ReviewWord }> | null {
  const newest = reviews.flatMap((review) => {
    const word = isReviewerAuthor(review.author) && keep(review) ? wordOf(review) : null;
    return word === null ? [] : [{ head: review.commit, word, at: review.at }];
  }).sort((a, b) => b.at - a.at)[0];
  return newest === undefined ? null : { head: newest.head, word: newest.word };
}

/** The word `review` reads as, or null for one that is no verdict. */
const wordOf = (review: Review): ReviewWord | null => (asksForDecision(review) ? "needs a decision" : REVIEW_WORDS[review.state] ?? null);

/** The newest word of the reviewer's review on a head other than `head`, with that head, or null (A11-119). */
export function earlierReviewWord(reviews: readonly Review[], head: string): Readonly<{ head: string; word: ReviewWord }> | null {
  return reviewWordOf(reviews, (r) => r.commit !== head);
}

/** How long one clone's `origin` is read for, so a clone on a stalled mount keeps a sweep waiting for no longer. */
const ORIGIN_TIMEOUT_MS = 3000;
/** How long a read origin is kept before {@link warmOrigins} reads it again: the sweeps ask every few minutes, and a clone's remote does not change under them. */
const ORIGIN_KEPT_MS = 300_000;
const origins = new Map<string, { at: number; url: string | undefined }>();

/** The `origin` URL of the clone at a path, or undefined when it has none or is not a clone. */
export type OriginReader = (path: string) => string | undefined;

/**
 * Read the `origin` of every clone whose kept answer is older than {@link ORIGIN_KEPT_MS}, together and without holding the loop, and answer the reader of the kept answers (A11-282). The sweeps ask for every clone's
 * origin at once, and each of those was a `git` the board thread waited on: a clone read every five minutes, on a host under load, was a hold of 100 ms and more for each. A sweep warms the answers first and then reads them
 * from the cache. Never rejects: a clone it cannot read is kept as having none, but a `git` that was cut off or did not start says nothing, and the answer before it stands. THE READER IS THE ANSWER (A11-433): the lookups that need an origin take it as an argument, so none can read the cache before it is warmed.
 */
export async function warmOrigins(clones: Clones, now: () => number = Date.now): Promise<OriginReader> {
  const stale = [...new Set(Object.values(clones))].filter((path) => {
    const held = origins.get(path);
    return held === undefined || now() - held.at >= ORIGIN_KEPT_MS;
  });
  const env = sandboxGitEnv();
  const withoutEnv = Object.keys(process.env).filter((name) => !(name in env));
  await Promise.all(stale.map(async (path) => {
    // A clone that is not on this machine has no origin to read, and asking `git` for it would only wait for the answer `git` gives: none.
    if (!existsSync(path)) return void origins.set(path, { at: now(), url: undefined });
    const answer = await realExecAsync("git", ["-C", path, "remote", "get-url", "origin"], { env: Object.fromEntries(Object.entries(env).filter((pair): pair is [string, string] => pair[1] !== undefined)), withoutEnv, timeoutMs: ORIGIN_TIMEOUT_MS });
    origins.set(path, { at: now(), url: originIn(answer, origins.get(path)?.url) });
  }));
  return keptOriginOf;
}

/** The origin URL a `git remote get-url` that ended with `status` and printed `stdout` says, or the one read `before` for a `git` that ended with no status. PURE. */
function originIn({ status, stdout }: Readonly<{ status: number | null; stdout: string }>, before: string | undefined): string | undefined {
  if (status === null) return before;
  return status === 0 ? stdout.trim() : undefined;
}

/**
 * The `origin` URL of the clone at `path` as {@link warmOrigins} last read it. IT SPAWNS NOTHING (A11-433): it once read a clone the cache missed with a synchronous `git`, on the board thread. An answer older than
 * {@link ORIGIN_KEPT_MS} is still the last one read, since a clone's remote does not change under the board.
 */
function keptOriginOf(path: string): string | undefined {
  return origins.get(path)?.url;
}

/** The key under which `clones` lists the clone of `repository` (`owner/name`), or undefined when it lists none: a writer places a ticket by this key. `remote` is the reader {@link warmOrigins} answers. */
export function cloneKeyForRepository(clones: Clones, repository: string, remote: OriginReader): string | undefined {
  return repositoriesOfClones(clones, remote).find((cloned) => cloned.repository === repository)?.key;
}

/** Each clone of `clones` with the repository it is the checkout of: the declaration's, else its remote's, else its key taken as a name under the primary's owner (A11-360). */
function repositoriesOfClones(clones: Clones, remote: OriginReader): { key: string; repository: string }[] {
  const { config, identity } = reviewerGate();
  const owner = identity.REPO.split("/")[0];
  const code = config.homeProjectDeclaration().code;
  return Object.entries(clones).map(([key, path]) => ({ key, repository: repositoryOfClone(key, path, { code, remote }) ?? `${owner}/${key}` }));
}

/**
 * The repositories whose open pull requests the pool reviews (A11-119): the primary's, the project's declared ones, and the repositories the host's clones are checkouts of. These are the repositories the reviewer plugin
 * gives a seat to, so a pull request of any other is one no reviewer could start for. A clone's repository is found from the declaration or its git remote (`remote`, the reader {@link warmOrigins} answers), never from its key (A11-360: the key `github` of the clone
 * of `.github` listed `a11ign/github`). A clone whose remote cannot be read is listed under its key as a name, as `clones` lists a clone (`doctor` fails a key that is no repository).
 */
export function reviewedRepositoriesOf(clones: Clones, remote: OriginReader): string[] {
  const { config, identity } = reviewerGate();
  return [...new Set([identity.REPO, ...config.homeProjectDeclaration().code.map((declared) => declared.repo), ...repositoriesOfClones(clones, remote).map(({ repository }) => repository)])];
}

/**
 * What a start of a reviewer by hand says, here and through the board's `review` (HEY-5): the seat, the head, a claim it took over, and why it has none (A11-172), since nothing on GitHub shows that. PURE.
 *
 * @param launched what the reviewer answered the start with
 * @param url the pull request's address
 * @param head the head it was started at
 */
export function startedWords(launched: Readonly<{ label: string; tookOver?: string | null; unclaimed?: string }>, url: string, head: string): string {
  const { label, tookOver, unclaimed } = launched;
  const takeover = tookOver ? `; ${tookOver}` : "";
  const claimless = unclaimed === undefined ? "" : `; started without a claim on GitHub, because no other instance is seen: ${unclaimed}`;
  return `started ${label} for ${url} at ${head.slice(0, 8)}${takeover}${claimless}; its verdict posts as a review on the pull request`;
}

/** Where a pool keeps what it remembers of its reviewers: `tickets/reviewers.json` under the state directory. */
export function reviewerMemoryPath(stateDir: string): string {
  return join(stateDir, "tickets", "reviewers.json");
}

/**
 * What a re-post of a reviewer's verdict has done for one `url@head` (A11-83): how many attempts were made, and the reason the last one was refused.
 * Kept on disk, so a restart does not reset the count. `fresh` is set once the pool has started a FRESH reviewer for the head after the first one ended with no verdict file and its one
 * prompt came to nothing (A11-459): a head gets one, and a second ending with no file is the failure the run says. `retryAt` is set once the pool has given up on the head's verdict that way (A11-485): at that time (epoch ms) it starts
 * the cycle again with a fresh reviewer, so a give-up is moved on by the pool and never parked for a person. On disk, so a restart keeps the retry. `since` is set on the record of a RE-REVIEW's verdict (HEY-145): the time of the
 * look of the re-review it belongs to, which tells it from a first review's record and from an earlier re-review's.
 * `blocked` is set once the head's reviewer said it can give no verdict (HEY-275): the pool then prompts, starts and schedules nothing for the head by itself. An older board ignores it.
 */
export type Repost = { attempts: number; reason?: string; fresh?: true; retryAt?: number; since?: number; blocked?: Blocked };

/** Why a head's reviewer could give no verdict (HEY-275), its words cleaned, when it wrote so (`at`, epoch ms), and when the worker was `asked` to mend the acceptance, once for the head. */
export type Blocked = ReviewBlock & Readonly<{ asked?: number }>;

/**
 * What a reviewer was started against for one `url@head` (A11-235): when it started, and the pull request body it was started with. A description edit is not a new head, so this is what a later look compares
 * the body with, and the time a reply has to follow. The newest start of the head is the one kept. `decisions` is the ticket's decisions the start was briefed with, empty when it was briefed with none (A11-250);
 * a look written before then has none, and its decisions are unknown: the head is never re-reviewed for them. A Decisions change is a new decision, so this is what a later look compares them with. `plan` is the plan's decisions the start was briefed
 * with (A11-290), kept the same way: a planner's amendment of a decision is a new decision too, and a look without it is never re-reviewed for the plan. `decided` is the lines of the ticket's Decisions that changed and so summoned this re-review (A11-290),
 * absent for a start no Decisions change summoned: a re-review that stays not convinced after them is a stand-off the planner is shown at once. `rereview` is what a re-review's brief was told had
 * answered the review (HEY-141), so a re-review a restart took is briefed with it again: the look then holds the description and the Decisions as that start saw them, and no later comparison finds the change.
 * A re-review started again with that same brief keeps the look it stands in for (HEY-145), so what arrived since is still new to a later comparison, and `startedAt` then says when the reviewer that runs now was started.
 * `briefed` is the ticket's decisions the reviewer that runs NOW was started with (HEY-325), which `decisions` is not for a stand-in: absent for a reviewer the board only adopted, or one no run's ticket briefed.
 * `seat` is the label of the seat the reviewer was started in (HEY-341), absent for one the pool did not start. `asked` is the `needs a decision` the door would not post, kept for the card, and `askedAt` is when the board kept it (HEY-146): a session's answer counts for it only when it is newer than that. A look kept before then has `asked` and no `askedAt`, and its answers are counted from `at`.
 */
export type Look = { at: number; startedAt?: number; body: string; decisions?: string; briefed?: string; plan?: string; decided?: string; asked?: string; askedAt?: number; refusedOver?: string; rereview?: ReviewBrief["rereview"]; seat?: string };

/**
 * What herdr's refusals to start the reviewer for one `url@head` have come to (A11-241): herdr's reason for the last one, and how many in a row gave that same reason. A different reason starts the count again at 1.
 * Kept on disk, so a restart does not reset the count and `atomaut doctor`, a separate process, can read it.
 */
export type StartRefusal = { reason: string; count: number };

/**
 * The reviewer's approval the board recorded for a head with an equal patch (A11-482): the commit it was given at (`from`), the review's address, when the board recorded it, and when it asked the arm bot to arm the pull request
 * (`asked`, absent until an ask was made). A stacked pull request rebased onto main after the one below it merged has a new head and the same patch, and the verdict door refuses a second review there.
 */
export type Carried = { from: string; review: string; at: number; asked?: number };

/** The pull request and the head a `url@head` key of the memory names (A11-241). A pull request's address holds no `@`, so the last one splits them. */
export function splitHeadKey(key: string): { url: string; head: string } {
  const at = key.lastIndexOf("@");
  return { url: key.slice(0, at), head: key.slice(at + 1) };
}

/**
 * What a pool remembers of its reviewers across a restart: the head each seat's reviewer was started for (`heads`, by seat label), the reviewers
 * started (`started`, `url@head`), the verdicts a worker was asked to answer (`resumed`, `url@head`), the re-posts of a verdict not on its pull request
 * (`reposts`, `url@head`), the heads a reply to a block earned one re-review of (`rereviewed`, `url@head`, A11-156), and when each OTHER instance was last seen under the review claim's
 * context on any head (`seen`, by instance name, epoch ms, A11-172), and why a reviewer started WITHOUT a claim has none (`unclaimed`, `url@head` to GitHub's reason, A11-172), which the board keeps saying
 * while it runs, across a restart and for a `ticket:review` start too, and the look each head's newest start had (`looks`, `url@head`, A11-235), and herdr's refusals to start a head's reviewer (`refusals`, `url@head`, A11-241), and the approvals carried to a head with an equal patch (`carried`, `url@head`, A11-482), and the reviewer starts of the last hour, each marked when it was a restart (`starts`, A11-519). The pool holds it and the port reads `heads` and writes `seen`.
 */
export type ReviewerMemory = { heads: Map<string, string>; started: Set<string>; resumed: Set<string>; reposts: Map<string, Repost>; rereviewed: Set<string>; seen: Map<string, number>; unclaimed: Map<string, string>; looks: Map<string, Look>; refusals: Map<string, StartRefusal>; carried: Map<string, Carried>; starts: ReviewerStart[] };

/** Nothing remembered: what a pool starts from when there is no file, and what a file it cannot read is read as. */
export const noReviewerMemory = (): ReviewerMemory => ({ heads: new Map(), started: new Set(), resumed: new Set(), reposts: new Map(), rereviewed: new Set(), seen: new Map(), unclaimed: new Map(), looks: new Map(), refusals: new Map(), carried: new Map(), starts: [] });

/**
 * The memory on disk. A file that is not there is nothing remembered yet; one that is there and is not what `writeReviewerMemory` writes is
 * `unreadable`, and is also nothing remembered. Neither throws.
 */
export function readReviewerMemory(path: string): { memory: ReviewerMemory; unreadable: boolean } {
  const nothing = ({ unreadable }: { unreadable: boolean; }) => ({ memory: noReviewerMemory(), unreadable });
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return nothing({ unreadable: (error as NodeJS.ErrnoException).code !== "ENOENT" });
  }
  try {
    const data = JSON.parse(text);
    // `reposts` is absent in a file written before A11-83: nothing was re-posted then. `rereviewed` is absent in a file written before A11-156: no head was re-reviewed then.
    const reposts: Record<string, unknown> = data?.reposts ?? {};
    const rereviewed: unknown = data?.rereviewed ?? [];
    // `seen` and `unclaimed` are absent in a file written before A11-172, and in one for a pool that saw no other instance and started nothing without a claim. An entry of either that is not the right
    // type is left out, not a reason to forget every started head: neither is what keeps a head from being started twice.
    const entriesOf = <T>(value: unknown, isT: (item: unknown) => item is T): [string, T][] =>
      (typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value).filter((entry): entry is [string, T] => isT(entry[1])) : []);
    // `looks` is absent in a file written before A11-235 (and a look has no `decisions` before A11-250), and a look that is not the right shape is left out like a `seen` entry: the head then has none, and is re-reviewed by a reply only.
    const lookOf = (value: unknown): value is Look => value !== null && typeof value === "object" && Number.isFinite((value as Look).at) && typeof (value as Look).body === "string"
      && ((value as Look).decisions === undefined || typeof (value as Look).decisions === "string") && ((value as Look).plan === undefined || typeof (value as Look).plan === "string")
      && ((value as Look).decided === undefined || typeof (value as Look).decided === "string") && isReadableRefusal(value as Look)
      && isReadableRereview(value as Look) && ((value as Look).seat === undefined || typeof (value as Look).seat === "string");
    // `refusals` is absent in a file written before A11-241, and in one for a pool whose starts herdr never refused. One that is not the right shape is left out like a `look`: its head is then refused again from a count of 1.
    const refusalOf = (value: unknown): value is StartRefusal => value !== null && typeof value === "object" && typeof (value as StartRefusal).reason === "string"
      && Number.isInteger((value as StartRefusal).count) && (value as StartRefusal).count >= 1;
    // `carried` is absent in a file written before A11-482, and in one for a pool that carried no approval. One that is not the right shape is left out: its head is then read again, and carried again if its approval still stands.
    const carriedOf = (value: unknown): value is Carried => value !== null && typeof value === "object" && typeof (value as Carried).from === "string" && typeof (value as Carried).review === "string"
      && Number.isFinite((value as Carried).at) && ((value as Carried).asked === undefined || Number.isFinite((value as Carried).asked));
    if (malformedMemory(data, reposts, rereviewed)) {
      throw new Error("not a reviewer memory");
    }
    return { memory: { heads: new Map(Object.entries(data.heads) as [string, string][]), started: new Set(data.started), resumed: new Set(data.resumed),
      reposts: new Map(Object.entries(reposts) as [string, Repost][]), rereviewed: new Set(rereviewed as string[]),
      seen: new Map(entriesOf(data.seen, (at): at is number => typeof at === "number" && Number.isFinite(at))), unclaimed: new Map(entriesOf(data.unclaimed, (reason): reason is string => typeof reason === "string")),
      looks: new Map(entriesOf(data.looks, lookOf)), refusals: new Map(entriesOf(data.refusals, refusalOf)), carried: new Map(entriesOf(data.carried, carriedOf)), starts: startsOf(data.starts) }, unreadable: false };
  } catch {
    return nothing({ unreadable: true });
  }
}

/** Whether the parsed `data` is no reviewer memory: `heads` is not a map of strings, `started`, `resumed` and `rereviewed` are not lists of strings, or `reposts` is not a map of well-formed re-posts. PURE. */
function malformedMemory(data: any, reposts: Record<string, unknown>, rereviewed: unknown): boolean {
  return data === null || typeof data !== "object" || data.heads === null || typeof data.heads !== "object"
    || !Object.values(data.heads).every((head) => typeof head === "string") || !stringsOf(data.started) || !stringsOf(data.resumed) || !stringsOf(rereviewed)
    || reposts === null || typeof reposts !== "object" || !Object.values(reposts).every(repostOf);
}

/** Whether `value` is a list of strings. PURE. */
function stringsOf(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Whether `value` is a well-formed re-post record. PURE. */
function repostOf(value: any): boolean {
  return value !== null && typeof value === "object" && Number.isInteger(value.attempts) && value.attempts >= 0
    && (value.reason === undefined || typeof value.reason === "string") && (value.fresh === undefined || value.fresh === true) && (value.retryAt === undefined || Number.isFinite(value.retryAt))
    && (value.since === undefined || Number.isFinite(value.since)) && (value.blocked === undefined || isBlocked(value.blocked));
}

/** Whether `value` is a well-formed record of a blocked review. PURE. */
function isBlocked(value: any): value is Blocked {
  return value !== null && typeof value === "object" && (value.fault === "acceptance" || value.fault === "environment") && typeof value.command === "string" && typeof value.reason === "string"
    && Number.isFinite(value.at) && (value.asked === undefined || Number.isFinite(value.asked));
}

/**
 * The starts a memory file's `value` holds (A11-519): none for a file written before A11-519, or for a pool that started nothing in the last hour, since only a memory with a start writes them. A start that is not the
 * right shape is left out: it is one fewer counted, and no reason to forget the rest. PURE.
 */
function startsOf(value: unknown): ReviewerStart[] {
  return Array.isArray(value) ? value.filter(isReviewerStart) : [];
}

/** Whether what a look keeps of a re-review reads as one: `rereview`, what had answered the review, and `startedAt`, when the reviewer that runs now was started. PURE. */
const isReadableRereview = ({ rereview, startedAt }: Look): boolean =>
  (rereview === undefined || Array.isArray(rereview?.replies)) && (startedAt === undefined || Number.isFinite(startedAt));

/** Whether what a look keeps of a verdict the door would not post reads as one: the question `asked` and when (`askedAt`), and the commit of the block it was refused over (`refusedOver`). PURE. */
const isReadableRefusal = ({ asked, askedAt, refusedOver }: Look): boolean =>
  [asked, refusedOver].every((text) => text === undefined || typeof text === "string") && (askedAt === undefined || Number.isFinite(askedAt));

/** When the reviewer a look is of was started: later than the look's own time, `at`, for a re-review that stands in for an earlier one and keeps its look, which `startedAt` says (HEY-145). PURE. */
export const startOfLook = ({ at, startedAt }: Look): number => startedAt ?? at;

/** Writes the memory whole, through a temporary file renamed over the last one, so a write that stops midway leaves that last one. */
export function writeReviewerMemory(path: string, memory: ReviewerMemory): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify({ heads: Object.fromEntries(memory.heads), started: [...memory.started], resumed: [...memory.resumed],
    // Written only when there is one, so a file for a pool that re-posted nothing reads as it always did.
    ...(memory.reposts.size > 0 ? { reposts: Object.fromEntries(memory.reposts) } : {}),
    // Likewise: a file for a pool that re-reviewed nothing reads as it always did.
    ...(memory.rereviewed.size > 0 ? { rereviewed: [...memory.rereviewed] } : {}),
    // Likewise: a file for a pool that saw no other instance reads as it always did.
    ...(memory.seen.size > 0 ? { seen: Object.fromEntries(memory.seen) } : {}),
    // Likewise: a file for a pool that started every reviewer with its claim reads as it always did.
    ...(memory.unclaimed.size > 0 ? { unclaimed: Object.fromEntries(memory.unclaimed) } : {}),
    // Likewise: a file for a pool that started nothing reads as it always did.
    ...(memory.looks.size > 0 ? { looks: Object.fromEntries(memory.looks) } : {}),
    // Likewise: a file for a pool whose starts herdr never refused reads as it always did.
    ...(memory.refusals.size > 0 ? { refusals: Object.fromEntries(memory.refusals) } : {}),
    // Likewise: a file for a pool that carried no approval reads as it always did.
    ...(memory.carried.size > 0 ? { carried: Object.fromEntries(memory.carried) } : {}), ...(memory.starts.length > 0 ? { starts: memory.starts } : {}) }));
  renameSync(`${path}.tmp`, path);
}
