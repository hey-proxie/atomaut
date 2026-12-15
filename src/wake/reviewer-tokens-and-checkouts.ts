import { writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { Depth } from "../review-depth.ts";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { reviewerInstance, subjectMention } from "../review-attribution.ts";
import { INSIDE, OUTSIDE, type ReviewTrust } from "../review-trust.ts";
import { route } from "./exit-and-limits.ts";
import { type ReviewerEntry, spawnableReviewer, REVIEWER_REGISTRY_FILE } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { reviewCheckoutPath, reviewedRepositoryOf } from "../ticket-mode/reviewer-gate/reviewer-environment.ts";
import { type CheckoutDeps, reviewRepoRootOf } from "../ticket-mode/reviewer-gate/review-checkout.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";
import { prepareReviewCheckout, spawnReviewer } from "../reviewer-gate-sync.ts";
import { OUTSIDE_CHECKOUT_NOTE } from "../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
export { reviewerTokenMinter, ensureReviewerToken, removeReviewCheckout, prepareReviewCheckout, linkKeyedDependencies, spawnReviewer, defaultGit } from "../reviewer-gate-sync.ts";
export { REPO_ROOT, type CheckoutDeps, reviewCloneOf } from "../ticket-mode/reviewer-gate/review-checkout.ts";
export { linkReviewDependencies } from "../ticket-mode/reviewer-gate/review-links.ts";
export { spawnableReviewer, hasNoAgent, isReviewerOrder, REVIEWER_DEAD_AFTER_TICKS } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";

/**
 * agent-org#1348: the per-tick refresh. Every live INSIDE reviewer that has a checkout gets its token kept past the margin
 * ({@link ensureReviewerToken}). An OUTSIDE reviewer has no app and is skipped, as is a label whose checkout is not there yet.
 * @returns one line per failed refresh, labelled, for the caller to say; empty when every token is good.
 */
export function refreshLiveReviewerTokens(
  agents: { label: string; }[], registry: Record<string, ReviewerEntry>, mint: (tree: string) => string | null,
  { tree = reviewCheckoutPath, exists = existsSync }: { tree?: (label: string) => string, exists?: (path: string) => boolean } = {},
): string[] {
  const failures: string[] = [];
  for (const label of liveReviewers(agents)) {
    if (registry[label]?.trust === OUTSIDE || !exists(tree(label))) continue;
    const why = mint(tree(label));
    if (why !== null) failures.push(`${label}: ${why}`);
  }
  return failures;
}

/**
 * The live reviewer instances -- workspaces labelled `reviewer-<n>`, the retired standing pane excluded.
 */
export function liveReviewers(agents: { label: string; }[]): string[] {
  return agents.filter((a) => reviewerInstance(a.label) !== null).map((a) => a.label);
}

/**
 * The number of the PRIMARY project's pull request an order is about, or `null` -- including for an order about a pull
 * request in another repository, whose bare number would name the wrong one. {@link orderPullRequestRef} says which.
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
 */
export function orderPullRequestRef(order: { causeKey?: string; }): { key: string; number: number; } | null {
  const match = /(?:^|\/)pr-(?:([a-z0-9][a-z0-9-]*)#)?([1-9][0-9]*)(?:\/|$)/.exec(String(order.causeKey ?? ""));
  return match === null ? null : { key: match[1] ?? "", number: Number(match[2]) };
}

/**
 * The verdict door as an order must spell it. `~/reviewer/bin` is on no PATH, so the bare `pr-review-verdict` the orders used to print
 * was `command not found` for `reviewer-3311` (#3316); this is the path `plugins/github/reviewer/install-reviewer-bin.sh` writes to by default, which
 * `reviewer-door-install.test.ts` reads out of the script. The shell expands `$HOME`.
 */
export const REVIEWER_DOOR = "$HOME/reviewer/bin/pr-review-verdict";

/**
 * THE TEXT FOR A LIVE REVIEWER, WITH ITS TREE RE-POINTED FIRST (#2771). `reviewerTarget` re-points a tree only for an order
 * whose cause the tick generates, and that cause's key bakes in the head it was made at, so it is offered once per pull request:
 * a `reviewer-<n>` already awaiting its verdict was never re-pointed by the second push, and the only path an author is told to
 * use after one (`prompt:session`, a re-prompt or a queued handoff) carried prose alone. Measured on `reviewer-2754`: its tree
 * stayed at the first head while the pull request moved through two more, and its verdict headers named heads its tree was not at.
 *
 * SO EVERY DELIVERY TO A REVIEWER INSTANCE ASKS FOR IT, from the two places one is typed -- `targetFor` for the tick (an order
 * about the instance's own pull request whose cause is not a reviewer cause) and `promptOrQueue` for a direct prompt -- and it is
 * asked when the text is DELIVERED, never when it is written, so a reviewer mid-turn does not have its files switched under a
 * running Acceptance. A QUEUED `prompt:session` order reaches `targetFor`'s re-point too (#3031): `reviewerMismatch` used to refuse it first,
 * because a handoff's cause key names no pull request, and the tick never delivered one to a reviewer.
 *
 * A REFUSAL DOES NOT SWALLOW THE ORDER: the author's words may exist nowhere else. The text says instead that the tree may be
 * STALE and how to tell, because the verdict header a reviewer writes from the network names the true head and is exactly what
 * makes a stale tree look fine. A session that is no instance of a repository the project DECLARES is returned unchanged: nothing
 * is fetched for it, because no tree of it was ever made (#2991: a KEYED instance of a declared key IS re-pointed, from its clone
 * into its keyed ref, and a declared key whose clone the host does not name gets the refusal text, not silence).
 */
export function repointedForReviewer(order: { session: string; prompt: string; }, checkout: CheckoutDeps = {}): { prompt: string; } {
  const instance = reviewerInstance(order.session);
  if (instance === null || (instance.key !== "" && codeRepositoryOf(instance.key) === null)) return { prompt: order.prompt };
  const pr = instance.number;
  const prepared = prepareReviewCheckout({ pr, session: order.session, ...checkout });
  if ("refusal" in prepared) {
    return { prompt: `${order.prompt}\n\nYOUR CHECKOUT WAS NOT RE-POINTED (${prepared.refusal}). It may be at an OLDER head than `
      + "the pull request: run `git rev-parse HEAD` in it and compare with the head your verdict will name before you trust a run there." };
  }
  return { prompt: `${order.prompt}\n\nYour checkout of #${pr}, \`${prepared.path}\`, has just been re-pointed to the pull request's `
    + `current head \`${prepared.head.slice(0, 8)}\`.` };
}

/** `codexConfig` reads the reviewer's codex config, a seam so a test can hold either answer */
export type ReviewerDeps = {run: (args: string[]) => string, reviewerEnv?: Record<string, string>, reviewerToken?: (tree: string) => string | null, checkout?: CheckoutDeps, registry?: () => Record<string, ReviewerEntry>, registerReviewer?: (session: string, trust?: ReviewTrust) => void, memory?: () => string | null, codexConfig?: () => string | null, startHold?: () => string | null};

/**
 * WHERE A REVIEWER ORDER GOES, and what it carries: the instance for its pull request, started when none exists,
 * with its tree at the pull request's current head. NOTHING ELSE CAN RECEIVE IT -- no roster, no fallback, no
 * other instance (Done-when 8) -- so this asks {@link route} for the order's own session and for nothing more.
 *
 * ORDER OF THE STEPS IS THE POINT. The checkout is prepared BEFORE a pane is opened or a prompt typed, so a failed
 * fetch costs no process and no order names a path that is not there; a `reviewer-<n>` that exists and is working
 * WAITS for the next tick, because a second workspace under its label would make `route` ambiguous.
 */
export function reviewerTarget(order: { session: string; cause?: string; causeKey?: string; prompt: string; reviewDepth?: Depth; trust?: ReviewTrust; }, live: { label: string; status: string; }[], deps: ReviewerDeps): {
    label: string; profile?: { kind: string; model: string; effort: string; }; reviewer: true;
    order: { prompt: string; }; workspace?: string;
} | { refusal: string; } {
  if (order.trust !== INSIDE && order.trust !== OUTSIDE) return { refusal: `no reviewer for "${order.session}": the order does not say whether its pull request is inside the org` };
  const wrong = reviewerMismatch(order, order.session);
  if (wrong !== null) return { refusal: wrong };
  const withoutTree = noReviewCheckoutFor(order.session);
  if (withoutTree !== null) return { refusal: withoutTree };
  const routed = route(order.session, live, []);
  // A LIVE REVIEWER KEEPS THE TRUST IT WAS STARTED WITH. A prompt sent to an inside reviewer carries an outside pull request to a pane with the
  // reviewer's credentials, and the reverse leaves an outside reviewer answering a pull request that was never its to read; so it is refused,
  // and the reviewer that is there is left to finish or be ended. An entry with no trust is inside, which is what every entry before #1311 was.
  const started = deps.registry?.()[order.session]?.trust ?? INSIDE;
  if (!("refusal" in routed) && started !== order.trust) {
    return { refusal: `reviewer "${order.session}" was started ${started === OUTSIDE ? "outside" : "inside"} the org, and this pull request is ${order.trust === OUTSIDE ? "outside" : "inside"}: not sent` };
  }
  if ("refusal" in routed) {
    const may = spawnableReviewer(order, live, deps.registry?.());
    if ("refusal" in may) return { refusal: `${routed.refusal}; ${may.refusal}` };
    // A NEW REVIEWER IS HELD FOR MEMORY TOO (#2508), and BEFORE its checkout: the fetch and the worktree are the first
    // things it would cost. A `reviewer-<n>` that is live is not asked -- it adds no process. The cost of the hold is one
    // tick of merge latency, since the order is offered again; a `claude`-sized process added to a host whose kernel is
    // choosing victims can take `herdr.service` and every agent with it, so the two are not the same size.
    const held = deps.memory?.() ?? null;
    if (held !== null) return { refusal: `${routed.refusal}; no spawn: ${held}` };
    // THE START BUDGET IS ASKED BEFORE THE CHECKOUT TOO (agent-org#1025): a deferred start must not cost a fetch and a worktree it will not use.
    const spent = deps.startHold?.() ?? null;
    if (spent !== null) return { refusal: `${routed.refusal}; ${spent}` };
  }
  // THE REF, NOT `orderPullRequest`: that answers `null` for another repository's pull request, and `Number(null)` is 0 (#2969).
  const pr = Number(orderPullRequestRef(order)?.number);
  const checkout = prepareReviewCheckout({ pr, session: order.session, trust: order.trust, ...deps.checkout });
  if ("refusal" in checkout) return checkout;
  const carried = withReviewCheckout(order, checkout, pr);
  if (!("refusal" in routed)) return { label: routed.label, reviewer: true, order: carried };
  const spawn = spawnReviewer(order, live, { run: deps.run, env: deps.reviewerEnv, cwd: checkout.path,
    registry: deps.registry?.(), codexConfig: deps.codexConfig, token: deps.reviewerToken });
  if ("refusal" in spawn) return { refusal: `${routed.refusal}; ${spawn.refusal}` };
  // REGISTERED BEFORE THE PROMPT, as the engineer path does: a refused prompt leaves the process running.
  deps.registerReviewer?.(spawn.label, order.trust);
  return { label: spawn.label, profile: spawn.profile, reviewer: true, order: carried, workspace: spawn.workspace };
}

/**
 * WHY NO REVIEW CHECKOUT CAN BE MADE FOR THIS INSTANCE, or `null` when one can (#2618, lifted for a declared key by #2969). A tree is
 * made by fetching `refs/pull/<n>/head` from `origin` of a repository root, and the tick's own checkout's `origin` is the primary
 * project's repository: for `reviewer-<key>-<n>` that fetch would put the primary's pull request `<n>` in front of a reviewer of
 * another repository's -- the wrong review, presented as the right one. So the root of a keyed instance is its DECLARED CLONE
 * ({@link reviewRepoRootOf}); a key the project does not declare, or one the host gives no clone, is still REFUSED, by name, and not sent.
 */
export function noReviewCheckoutFor(session: string): string | null {
  const where = reviewRepoRootOf(session);
  return "refusal" in where ? where.refusal : null;
}

/**
 * The order's text, with the sentence that says where the reviewer's tree is and what it cannot do to it. The path
 * named here is one {@link prepareReviewCheckout} has just verified exists, so it is the only path an order names.
 */
export function withReviewCheckout(order: { prompt: string; session: string; trust?: ReviewTrust; }, checkout: { path: string; head: string; note?: string; }, pr: number) {
  // #1311: AN OUTSIDE REVIEWER IS NOT SIGNED AS THE REVIEWER. Its sandbox cannot reach the door, and the sentence that names the door and the
  // reviewer's account would tell it to post with an identity it was never given; its verdict is the block its prompt asks for, and nothing else.
  if (order.trust === OUTSIDE) return { ...order, prompt: `${order.prompt}\n\nYour checkout of #${pr} is \`${checkout.path}\`, detached at the pull `
    + `request's head \`${checkout.head.slice(0, 8)}\`. Your sandbox is read-only: review from this path and do not make another checkout. `
    + `${checkout.note ?? OUTSIDE_CHECKOUT_NOTE}` };
  return { ...order, prompt: `${order.prompt}\n\nYour checkout of #${pr} is \`${checkout.path}\`, detached at the pull `
    + `request's current head \`${checkout.head.slice(0, 8)}\`. It was prepared for you and is re-pointed on every push. Your `
    + "sandbox cannot write `.git`, so `git checkout`, `git fetch` and `git worktree` are refused there: review from "
    + "this path and do not make another checkout.\n\n"
    + (checkout.note ?? "Its dependencies are already linked in (`node_modules`, linked for you: do not install or link your own), so the pull "
    + "request's Acceptance runs there as written, after `pnpm run build` when it needs `dist`.")
    + ` Your npm cache is \`${checkout.path}/node_modules/.cache/npm\`, the one place npm can write: set \`npm_config_cache\` to it if your pane does not.\n\n`
    + `SIGN AS \`${order.session}\`: your pane may not hold \`A11Y_REVIEWER_SESSION\` (one started outside the tick does not), so `
    + `post the verdict as \`${doorEnvironment(order.session)} ${REVIEWER_DOOR} <n> <convinced|not-convinced> <file>\` `
    + "and the verdict line's `by` names you." + doorRepositoryNote(order.session) };
}

/** The sentence that says WHY a keyed instance's door line carries `GH_REPO`; empty for the primary's, whose order is unchanged. */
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
 */
export function registerReviewer(paths: { registry: string; }, session: string, now: number = Date.now(), trust: ReviewTrust = INSIDE) {
  const registry: Record<string, ReviewerEntry> = readReviewerRegistry(paths.registry);
  // #1311: AN OUTSIDE ENTRY SAYS SO; an inside one is written exactly as it was before the trust existed.
  registry[session] = trust === OUTSIDE ? { spawnedAt: now, trust } : { spawnedAt: now };
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
}
