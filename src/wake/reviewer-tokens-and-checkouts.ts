import { writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { Depth } from "../review/review-depth.ts";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { reviewerInstance, subjectMention } from "../review/review-attribution.ts";
import { INSIDE, OUTSIDE, type ReviewTrust } from "../review/review-trust.ts";
import { route } from "./exit-and-limits.ts";
import { spawnableReviewer, REVIEWER_REGISTRY_FILE } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import type { ReviewerEntry } from "../ticket-mode/reviewer-gate/reviewer-invocation.types.ts";
import { reviewCheckoutPath, reviewedRepositoryOf } from "../ticket-mode/reviewer-gate/reviewer-environment.ts";
import { reviewRepositoryRootOf } from "../ticket-mode/reviewer-gate/review-checkout.ts";
import type { CheckoutDependencies } from "../ticket-mode/reviewer-gate/review-checkout.types.ts";
import { prepareReviewCheckout, spawnReviewer } from "../reviewer/reviewer-gate-sync.ts";
import { OUTSIDE_CHECKOUT_NOTE } from "../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
export { reviewerTokenMinter, ensureReviewerToken, removeReviewCheckout, prepareReviewCheckout, repointedForReviewer, linkKeyedDependencies, spawnReviewer, defaultGit } from "../reviewer/reviewer-gate-sync.ts";
export { REPO_ROOT, reviewCloneOf } from "../ticket-mode/reviewer-gate/review-checkout.ts";
export type { CheckoutDependencies as CheckoutDeps } from "../ticket-mode/reviewer-gate/review-checkout.types.ts";
export { linkReviewDependencies } from "../ticket-mode/reviewer-gate/review-links.ts";
export { spawnableReviewer, hasNoAgent, isReviewerOrder, REVIEWER_DEAD_AFTER_TICKS } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";

/**
 * Every live INSIDE reviewer that has a checkout gets its token kept past the margin
 * ({@link ensureReviewerToken}). An OUTSIDE reviewer has no app and is skipped, as is a label whose checkout is not there yet.
 * @param agents the agents on the board, each with its label
 * @param registry the reviewer entries, by label
 * @param options the minter, and the seams the checkouts are read through
 * @param options.mint mints a token for the checkout at a tree, and returns why it failed, or null
 * @param options.seams the checkout's tree for a label, and whether a path exists
 * @param options.seams.tree the checkout's path for a label
 * @param options.seams.exists whether a path exists
 * @returns one line per failed refresh, labelled, for the caller to say; empty when every token is good.
 */
export function refreshLiveReviewerTokens(
  agents: { label: string; }[], registry: Record<string, ReviewerEntry>,
  { mint, seams: { tree = reviewCheckoutPath, exists = existsSync } = {} }: { mint: (tree: string) => string | null; seams?: { tree?: (label: string) => string, exists?: (path: string) => boolean }; },
): string[] {
  const failures: string[] = [];
  for (const label of liveReviewers(agents)) {
    const failure = tokenRefreshFailure({ label, registry, mint, tree, exists });
    if (failure !== null) failures.push(failure);
  }
  return failures;
}

function tokenRefreshFailure({ label, registry, mint, tree, exists }: {
  label: string; registry: Record<string, ReviewerEntry>; mint: (tree: string) => string | null;
  tree: (label: string) => string; exists: (path: string) => boolean;
}): string | null {
  if (registry[label]?.trust === OUTSIDE || !exists(tree(label))) return null;
  const why = mint(tree(label));
  return why === null ? null : `${label}: ${why}`;
}

/**
 * The live reviewer instances -- workspaces labelled `reviewer-<n>`, the retired standing pane excluded.
 * @param agents the agents to pick from, each with its label
 */
export function liveReviewers(agents: { label: string; }[]): string[] {
  return agents.filter((a) => reviewerInstance(a.label) !== null).map((a) => a.label);
}

/**
 * The number of the PRIMARY project's pull request an order is about, or `null` -- including for an order about a pull
 * request in another repository, whose bare number would name the wrong one. {@link orderPullRequestRef} says which.
 * @param order the order whose pull request is named by its cause key
 * @param order.causeKey the cause key that names the pull request
 */
export function orderPullRequest(order: { causeKey?: string; }): number | null {
  const ref = orderPullRequestRef(order);
  return ref === null || ref.key !== "" ? null : ref.number;
}

/**
 * The pull request an order is ABOUT -- its repository's key and its number -- read from its cause key
 * (`reviewer-<n>/<cause>/pr-<n>/<head>`, and `reviewer-<key>-<n>/<cause>/pr-<key>#<n>/<head>` for another repository), or
 * `null` when the key names none. The gate writes the reference into the key of every order about a pull request, so this
 * reads the one fact an instance's exclusivity has to be judged on without asking GitHub.
 * @param order the order whose pull request is named by its cause key
 * @param order.causeKey the cause key that names the pull request
 */
export function orderPullRequestRef(order: { causeKey?: string; }): { key: string; number: number; } | null {
  const match = /(?:^|\/)pr-(?:([a-z0-9][a-z0-9-]*)#)?([1-9][0-9]*)(?:\/|$)/.exec(String(order.causeKey ?? ""));
  return match === null ? null : { key: match[1] ?? "", number: Number(match[2]) };
}

/**
 * The verdict door as an order must spell it, because `~/reviewer/bin` is on no PATH. It is the path `plugins/github/reviewer/install-reviewer-bin.sh`
 * writes to by default, which `reviewer-door-install.test.ts` reads out of the script. The shell expands `$HOME`.
 */
export const REVIEWER_DOOR = "$HOME/reviewer/bin/pr-review-verdict";

/** `codexConfig` reads the reviewer's codex config, a seam so a test can hold either answer */
export type ReviewerDeps = {run: (args: string[]) => string, reviewerEnv?: Record<string, string>, reviewerToken?: (tree: string) => string | null, checkout?: CheckoutDependencies, registry?: () => Record<string, ReviewerEntry>, registerReviewer?: (session: string, trust?: ReviewTrust) => void, memory?: () => string | null, codexConfig?: () => string | null, startHold?: () => string | null};

/**
 * WHERE A REVIEWER ORDER GOES, and what it carries: the instance for its pull request, started when none exists,
 * with its tree at the pull request's current head. NOTHING ELSE CAN RECEIVE IT -- no roster, no fallback, no
 * other instance (Done-when 8) -- so this asks {@link route} for the order's own session and for nothing more.
 *
 * ORDER OF THE STEPS IS THE POINT. The checkout is prepared BEFORE a pane is opened or a prompt typed, so a failed
 * fetch costs no process and no order names a path that is not there; a `reviewer-<n>` that exists and is working
 * WAITS for the next tick, because a second workspace under its label would make `route` ambiguous.
 * It reads the pull request's ref, not `orderPullRequest`, because that answers `null` for another repository's pull request and `Number(null)` is 0.
 * The reviewer is registered before its prompt is sent, because a refused prompt leaves the process running.
 * @param order the reviewer order: its session, cause, prompt and trust
 * @param order.session the session the order is for
 * @param order.cause what the order is about
 * @param order.causeKey the key that names its pull request
 * @param order.prompt the text the reviewer is sent
 * @param order.reviewDepth how deep the review goes
 * @param order.trust whether the pull request is inside the org or outside
 * @param live the running agents, each with its label and status
 * @param deps the seams the order runs through: the command runner, the reviewer's environment and token, the checkout, the registry, and the holds on a spawn
 */
export function reviewerTarget(order: { session: string; cause?: string; causeKey?: string; prompt: string; reviewDepth?: Depth; trust?: ReviewTrust; }, live: { label: string; status: string; }[], deps: ReviewerDeps): {
    label: string; profile?: { kind: string; model: string; effort: string; }; reviewer: true;
    order: { prompt: string; }; workspace?: string;
} | { refusal: string; } {
  const early = reviewerRefusalBeforeRoute(order);
  if (early !== null) return { refusal: early };
  const routed = route(order.session, live, { roster: [] });
  const refusal = routeRefusal({ order, live, routed, deps });
  if (refusal !== null) return { refusal };
  return placeReviewer({ order, live, routed, deps });
}

function reviewerRefusalBeforeRoute(order: { session: string; trust?: ReviewTrust; causeKey?: string; }): string | null {
  if (order.trust !== INSIDE && order.trust !== OUTSIDE) return `no reviewer for "${order.session}": the order does not say whether its pull request is inside the org`;
  const wrong = reviewerMismatch(order, order.session);
  if (wrong !== null) return wrong;
  return noReviewCheckoutFor(order.session);
}

type ReviewerPlacement = { order: Parameters<typeof reviewerTarget>[0]; live: Parameters<typeof reviewerTarget>[1]; routed: ReturnType<typeof route>; deps: ReviewerDeps; };

function routeRefusal({ order, live, routed, deps }: ReviewerPlacement): string | null {
  const mismatch = trustMismatchRefusal(order, routed, deps);
  if (mismatch !== null) return mismatch;
  if (!("refusal" in routed)) return null;
  const block = spawnBlockSuffix(order, live, deps);
  return block === null ? null : `${routed.refusal}; ${block}`;
}

function placeReviewer({ order, live, routed, deps }: ReviewerPlacement): ReturnType<typeof reviewerTarget> {
  const pr = Number(orderPullRequestRef(order)?.number);
  const checkout = prepareReviewCheckout({ pr, session: order.session, trust: order.trust, ...deps.checkout });
  if ("refusal" in checkout) return checkout;
  const carried = withReviewCheckout(order, checkout, pr);
  if (!("refusal" in routed)) return { label: routed.label, reviewer: true, order: carried };
  return startReviewer({ order, live, refusal: routed.refusal, carried, cwd: checkout.path, deps });
}

function startReviewer({ order, live, refusal, carried, cwd, deps }: {
  order: Parameters<typeof reviewerTarget>[0]; live: Parameters<typeof reviewerTarget>[1]; refusal: string;
  carried: ReturnType<typeof withReviewCheckout>; cwd: string; deps: ReviewerDeps;
}): ReturnType<typeof reviewerTarget> {
  const spawn = spawnReviewer(order, live, { run: deps.run, env: deps.reviewerEnv, cwd,
    registry: deps.registry?.(), codexConfig: deps.codexConfig, token: deps.reviewerToken });
  if ("refusal" in spawn) return { refusal: `${refusal}; ${spawn.refusal}` };
  deps.registerReviewer?.(spawn.label, order.trust);
  return { label: spawn.label, profile: spawn.profile, reviewer: true, order: carried, workspace: spawn.workspace };
}

/**
 * WHY the live reviewer's trust and this pull request's trust disagree, or `null` when they agree or `routed` already refused: the reviewer that is
 * there keeps the trust `order` was started with, and a mismatch is refused by name rather than sent. `deps` answers for the registry.
 * A prompt sent to an inside reviewer would carry an outside pull request to a pane with the reviewer's credentials, and the reverse would leave an
 * outside reviewer answering a pull request that was never its to read. An entry with no trust is inside, as every entry written before trust was recorded is.
 * @param order the order whose trust is judged
 * @param order.session the reviewer's session
 * @param order.trust whether the pull request is inside the org or outside
 * @param routed where the order routes to, or the refusal it got
 * @param deps the seams that answer for the registry
 */
function trustMismatchRefusal(order: { session: string; trust?: ReviewTrust; }, routed: { label: string; } | { refusal: string; }, deps: ReviewerDeps): string | null {
  const started = deps.registry?.()[order.session]?.trust ?? INSIDE;
  if ("refusal" in routed || started === order.trust) return null;
  return `reviewer "${order.session}" was started ${started === OUTSIDE ? "outside" : "inside"} the org, and this pull request is ${order.trust === OUTSIDE ? "outside" : "inside"}: not sent`;
}

/**
 * WHY a spawned reviewer's order is blocked before its checkout, as the suffix after the route's own refusal, or `null` when nothing blocks it: a
 * reviewer `order` is not spawnable among the `live` ones, a memory hold, or a spent start budget each stop the spawn before it costs a fetch.
 * `deps` answers for the registry, the memory hold and the start budget.
 * A new reviewer is held for memory before its checkout, since the fetch and the worktree are the first things it would cost. A held spawn costs one
 * tick of merge latency, as the order is offered again, while a `claude`-sized process added to a host whose kernel is choosing victims can take
 * `herdr.service` and every agent with it.
 * The start budget is asked before the checkout too, so a deferred start costs no fetch and no worktree.
 * @param order the order that would spawn a reviewer
 * @param order.session the session the order is for
 * @param order.cause what the order is about
 * @param order.causeKey the key that names its pull request
 * @param live the running agents, each with its label and status
 * @param deps the seams that answer for the registry, the memory hold and the start budget
 */
function spawnBlockSuffix(order: { session: string; cause?: string; causeKey?: string; }, live: { label: string; status: string; }[], deps: ReviewerDeps): string | null {
  const may = spawnableReviewer(order, live, deps.registry?.());
  if ("refusal" in may) return may.refusal;
  const held = deps.memory?.() ?? null;
  if (held !== null) return `no spawn: ${held}`;
  const spent = deps.startHold?.() ?? null;
  if (spent !== null) return spent;
  return null;
}

/**
 * WHY NO REVIEW CHECKOUT CAN BE MADE FOR THIS INSTANCE, or `null` when one can (#2618, lifted for a declared key by #2969). A tree is
 * made by fetching `refs/pull/<n>/head` from `origin` of a repository root, and the tick's own checkout's `origin` is the primary
 * project's repository: for `reviewer-<key>-<n>` that fetch would put the primary's pull request `<n>` in front of a reviewer of
 * another repository's -- the wrong review, presented as the right one. So the root of a keyed instance is its DECLARED CLONE
 * ({@link reviewRepositoryRootOf}); a key the project does not declare, or one the host gives no clone, is still REFUSED, by name, and not sent.
 * @param session the reviewer's session, `reviewer-<n>` or a keyed one
 */
export function noReviewCheckoutFor(session: string): string | null {
  const where = reviewRepositoryRootOf(session);
  return "refusal" in where ? where.refusal : null;
}

/**
 * The order's text, with the sentence that says where the reviewer's tree is and what it cannot do to it. The path
 * named here is one {@link prepareReviewCheckout} has just verified exists, so it is the only path an order names.
 * An outside reviewer is not signed as the reviewer: its sandbox cannot reach the door, and naming the door would tell it to post with an identity it was never given.
 * @param order the order whose text is carried
 * @param order.prompt the order's text, before the checkout is named
 * @param order.session the reviewer's session
 * @param order.trust whether the pull request is inside the org or outside
 * @param checkout the checkout the reviewer works in, with its path, head and an optional note
 * @param checkout.path the checkout's path
 * @param checkout.head the commit the checkout is detached at
 * @param checkout.note the note for the reviewer, when there is one
 * @param pr the number of the pull request the checkout is of
 */
export function withReviewCheckout(order: { prompt: string; session: string; trust?: ReviewTrust; }, checkout: { path: string; head: string; note?: string; }, pr: number) {
  if (order.trust === OUTSIDE) return { ...order, prompt: `${order.prompt}\n\nYour checkout of #${pr} is \`${checkout.path}\`, detached at the pull `
    + `request's head \`${checkout.head.slice(0, 8)}\`. Your sandbox is read-only: review from this path and do not make another checkout. `
    + `${checkout.note ?? OUTSIDE_CHECKOUT_NOTE}` };
  return { ...order, prompt: insideCheckoutPrompt(order, checkout, pr) };
}

function insideCheckoutPrompt(order: { prompt: string; session: string; }, checkout: { path: string; head: string; note?: string; }, pr: number): string {
  return `${order.prompt}\n\nYour checkout of #${pr} is \`${checkout.path}\`, detached at the pull `
    + `request's current head \`${checkout.head.slice(0, 8)}\`. It was prepared for you and is re-pointed on every push. Your `
    + "sandbox cannot write `.git`, so `git checkout`, `git fetch` and `git worktree` are refused there: review from "
    + "this path and do not make another checkout.\n\n"
    + (checkout.note ?? "Its dependencies are already linked in (`node_modules`, linked for you: do not install or link your own), so the pull "
    + "request's Acceptance runs there as written, after `pnpm run build` when it needs `dist`.")
    + ` Your npm cache is \`${checkout.path}/node_modules/.cache/npm\`, the one place npm can write: set \`npm_config_cache\` to it if your pane does not.\n\n`
    + `SIGN AS \`${order.session}\`: your pane may not hold \`A11Y_REVIEWER_SESSION\` (one started outside the tick does not), so `
    + `post the verdict as \`${doorEnvironment(order.session)} ${REVIEWER_DOOR} <n> <convinced|not-convinced> <file>\` `
    + "and the verdict line's `by` names you." + doorRepositoryNote(order.session);
}

/**
 * The sentence that says WHY a keyed instance's door line carries `GH_REPO`; empty for the primary's, whose order is unchanged.
 * @param session the reviewer's session
 */
function doorRepositoryNote(session: string) {
  const repo = reviewedRepositoryOf(session);
  return repo === null ? "" : `\n\nThis pull request is in \`${repo}\`, not the primary's repository: every \`gh\` call and the door itself `
    + `need \`GH_REPO=${repo}\`, or they act on the primary's pull request of the same number.`;
}

/** The variables the verdict door is run with for `session`: its signature, and for a keyed instance the repository too (#2969). */
function doorEnvironment(session: string) {
  const repo = reviewedRepositoryOf(session);
  return `${repo === null ? "" : `GH_REPO=${repo} `}A11Y_REVIEWER_SESSION=${session}`;
}

/**
 * WHY THIS ORDER MAY NOT REACH THIS SESSION, or `null` when it may (#2401, Done-when 8). `reviewer-<n>` reviews
 * pull request n AND NOTHING ELSE: it belongs to no pool, so an order about any other pull request -- or about
 * none -- is refused even when the instance is idle and the only reviewer alive. FAIL CLOSED: an order whose key
 * names no pull request cannot be shown to be about this one.
 *
 * THE REPOSITORY IS PART OF "THAT PULL REQUEST" (#2618): `reviewer-7` and `reviewer-agent-org-7` are two instances, and an
 * order about PR 7 of the other repository is refused by each.
 *
 * ASKED OF EVERY ROUTED TARGET, whatever the cause and whether the route was direct or a fallback, because the
 * guarantee is about the instance and not about the two causes that usually address it.
 *
 * A HANDOFF TO THE INSTANCE IS JUDGED AS ABOUT ITS OWN PULL REQUEST (#3031). Its key names none, and "fail closed" refused
 * it on every tick for as long as the reviewer lived, so the re-prompt the routing rule tells an author to send
 * (`prompt:session -- reviewer-<n>`) never landed once the seat was idle. Only an order the queue addressed TO this label
 * is excused: a handoff to another session, or any derived order about another pull request, is refused as before.
 * A label that is not an instance (an engineer, a standing session, the retired pane) answers `null`: this file does not judge them.
 * @param order the order whose key names the pull request it is about
 * @param order.causeKey the key that names the pull request it is about
 * @param label the session the order would reach
 */
export function reviewerMismatch(order: { causeKey?: string; }, label: string): string | null {
  const owned = reviewerInstance(label);
  if (owned === null) return null;
  if (isHandoffTo(order, label)) return null;
  const pr = orderPullRequestRef(order);
  if (pr !== null && pr.key === owned.key && pr.number === owned.number) return null;
  return `"${label}" reviews PR ${subjectMention({ repoKey: owned.key, number: owned.number })} and nothing else, and this order is ${pr === null
    ? "about no pull request" : `about PR ${subjectMention({ repoKey: pr.key, number: pr.number })}`} (${order.causeKey})`;
}

/**
 * IS THIS ORDER AN AUTHORED HANDOFF ADDRESSED TO `label` ITSELF (#3031)? A handoff's cause key is `handoff/<session>/<id>`
 * ({@link handoffId}, and `batch-of-<n>` for a batch), written by the queue for the one session the author named, so it carries
 * no pull request and does not need one: the addressee IS the subject. The prefix is compared whole, `label` plus the slash,
 * so `handoff/reviewer-70/x` is not addressed to `reviewer-7`.
 * @param order the order whose cause key is compared
 * @param order.causeKey the key the handoff is addressed by
 * @param label the session the handoff must be addressed to
 */
function isHandoffTo(order: { causeKey?: string; }, label: string): boolean {
  return String(order.causeKey ?? "").startsWith(`handoff/${label}/`);
}

export function reviewerPathsFrom(ledgerPath: string): { registry: string; endings: string; absences: string; } {
  return { registry: `${dirname(ledgerPath)}/${REVIEWER_REGISTRY_FILE}`,
    endings: `${dirname(ledgerPath)}/reviewer-endings`, absences: `${dirname(ledgerPath)}/reviewer-absences` };
}

/**
 * Note that a reviewer instance was STARTED for `session`: the gate's auth detector reads `spawnedAt` to tell a
 * refresh that came after the instance started from one it lived through, and the teardown reads the keys.
 * An inside entry is written exactly as it was before trust was recorded.
 * @param paths the reviewer files, whose registry is written
 * @param paths.registry the path of the registry file
 * @param session the session the reviewer instance was started for
 * @param options when the instance started, and the trust it was started with
 * @param options.now when the instance started, in milliseconds
 * @param options.trust the trust the instance was started with
 */
export function registerReviewer(paths: { registry: string; }, session: string, { now = Date.now(), trust = INSIDE }: { now?: number; trust?: ReviewTrust; } = {}) {
  const registry: Record<string, ReviewerEntry> = readReviewerRegistry(paths.registry);
  registry[session] = trust === OUTSIDE ? { spawnedAt: now, trust } : { spawnedAt: now };
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
}
