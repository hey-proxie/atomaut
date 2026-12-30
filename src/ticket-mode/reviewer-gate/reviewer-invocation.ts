/**
 * The environment a reviewer's pane opens with, and the agent invocation that starts it (HEY-91). Whether one may be started at all is `reviewer-invocation/may-start.ts`.
 *
 * @module
 */

import { agentStartArguments } from "../../herdr-agents/agent-start.ts";
import type { Depth } from "../../review/review-depth.types.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import { OUTSIDE, outsideReviewArguments,outsideReviewerEnvironment } from "../../review/review-trust.ts";
import { BASE_ENV } from "../../test-host/private-temporary.ts";
import { runTemporaryDirectory } from "../../test-host/session-temporary.ts";
import { agentArguments,profileFor } from "../../worker-profile.ts";
import { CLAUDE_REVIEWER_EFFORT, claudeReviewerArguments } from "./claude-reviewer.ts";
import { reviewedRepositoryOf, reviewerEnvironment } from "./reviewer-environment.ts";
import type { CauseOrder, InvocationResult, PaneEnvironmentOptions, SpawnInvocationOptions,StartOrder } from "./reviewer-invocation.types.ts";

/**
 * The environment the reviewer's pane opens with: the outside reviewer's own, or the inside one's with the checkout.
 * @param session the session the reviewer's pane belongs to
 * @param trust whether the reviewer is inside the org or outside it
 * @param options the environment the inside reviewer is given, and the directory the pane opens in
 * @param options.env the environment the inside reviewer is given, if any
 * @param options.cwd the directory the pane opens in
 * @param options.tmpBase the base of the reviewer's private `TMPDIR`, when the board gives it one
 * @param options.nodeOptions the `NODE_OPTIONS` the pane would have had, the board's own unless given
 */
export const paneEnvironment = (session: string, trust: ReviewTrust | undefined, options: PaneEnvironmentOptions): Record<string, string> =>
  ({ ...testRunsIn(options.tmpBase, session), ...reviewHeap(options.nodeOptions), ...(trust === OUTSIDE ? outsideReviewerEnvironment(session, reviewedRepositoryOf(session)) : reviewerEnvironment(session, options.env, options.cwd)) });

/**
 * The heap of the Node programs a review runs: under the memory cap of its scope (HEY-610) Node 24 lowers its default from 4.2 GB to about 2.2 GB, and `tsc --noEmit` then aborts. It is what `lint:types` asks for.
 */
const REVIEW_HEAP = "--max-old-space-size=5120";

/** The `NODE_OPTIONS` of a reviewer's pane: the `inherited` ones, then {@link REVIEW_HEAP}, which wins over a heap among them. PURE but for the board's own. */
const reviewHeap = (inherited: string | undefined = process.env.NODE_OPTIONS): Record<string, string> => ({ NODE_OPTIONS: [inherited, REVIEW_HEAP].filter(Boolean).join(" ") });

/**
 * Where a test run of the reviewer makes its own directories: in the reviewer's private `TMPDIR`. The run's own default is beside that directory, under `~/.cache`, which the reviewer's sandbox does not let it write,
 * so an Acceptance command that runs the suite died before its first test. PURE.
 * @param temporaryBase the base of the reviewer's private `TMPDIR`; none for a reviewer without one, whose test runs keep their default
 * @param session the session the reviewer's pane belongs to
 */
const testRunsIn = (temporaryBase: string | undefined, session: string): Record<string, string> => (temporaryBase === undefined ? {} : { [BASE_ENV]: runTemporaryDirectory(temporaryBase, session) });

/**
 * The `agent start` call for the pane just opened, or the refusal (without the clause that names the workspace it closed, which the caller appends).
 * #4888: THE DEPTH SETS THE EFFORT the reviewer is started with; absent, the cause's own profile is what it was.
 * #1311: AN OUTSIDE REVIEWER IS STARTED IN A READ-ONLY SANDBOX, and only codex has the sandbox pair `outsideReviewArguments` replaces. A profile that is not
 * codex, or one with no sandbox to replace, is refused here rather than started with the sandbox it came with.
 * @param order the order being started
 * @param order.cause the order's cause, which chooses the reviewer's profile
 * @param order.reviewDepth how deep the review goes, when the order says
 * @param order.model the model the order asks for, when it does
 * @param order.session the session the worker is started in
 * @param order.causeKey the order's cause key, when it carries one
 * @param order.trust whether the pull request is inside the org or outside it
 * @param order.engine `claude` for a review on Claude Code (HEY-397), which `order.model` then names the model of
 * @param order.hidden the tickets' state folder, which a Claude reviewer may not read
 * @param order.searchHook what gives the reviewer its refusal of a wide search (HEY-482)
 * @param order.memoryFolder the reviewer's memory folder, which an inside Codex reviewer's sandbox is let write (HEY-487)
 * @param session the session the worker is started in
 * @param pane the pane the worker starts in
 */
export function startInvocation(order: StartOrder, session: string, pane: string): InvocationResult {
  return order.engine === "claude" ? claudeInvocation(order, session, pane) : codexInvocation(order, session, pane);
}

/** {@link startInvocation} on Codex, with the profile of the cause of `order`, as `session` in `pane`. */
function codexInvocation(order: StartOrder, session: string, pane: string): InvocationResult {
  const effort = depthEffort(order.reviewDepth);
  const invocation = spawnInvocation({ ...order, cause: String(order.cause) }, session, { pane, override: { effort, model: order.model } });
  if ("refusal" in invocation) return invocation;
  const isSandboxed = invocation.args.some((argument) => argument.startsWith("sandbox_mode="));
  const isOutside = order.trust === OUTSIDE;
  const canReadOnly = invocation.profile.kind === "codex" && isSandboxed;
  if (isOutside && !canReadOnly) {
    return { refusal: `no outside reviewer for "${session}": its profile (${invocation.profile.kind}) cannot be started read-only` };
  }
  return { args: [...(isOutside ? outsideReviewArguments(invocation.args) : invocation.args), ...writableFolders(order), ...(order.searchHook?.codex ?? [])], profile: invocation.profile };
}

/**
 * What lets an inside Codex reviewer's sandbox write its memory folder (HEY-487): an outside one's writes nothing.
 * @param order the order being started
 * @param order.trust whether the pull request is inside the org or outside it
 * @param order.memoryFolder the reviewer's memory folder, when it has one
 */
function writableFolders({ trust, memoryFolder }: StartOrder): string[] {
  return trust === OUTSIDE || memoryFolder === undefined ? [] : ["--add-dir", memoryFolder];
}

/** {@link startInvocation} on Claude Code, for `order`'s model, as `session` in `pane`: no outside reviewer is started on it, since only Codex has a read-only sandbox for one. */
function claudeInvocation(order: StartOrder, session: string, pane: string): InvocationResult {
  if (order.trust === OUTSIDE) return { refusal: `no outside reviewer for "${session}": Claude Code cannot be started read-only` };
  const profile = { kind: "claude", model: order.model ?? "opus", effort: CLAUDE_REVIEWER_EFFORT };
  return { profile, args: agentStartArguments(session, profile.kind, { pane, agentTail: claudeReviewerArguments({ model: profile.model, hidden: order.hidden, guarded: order.searchHook?.claude }) }) };
}

/**
 * The herdr invocation that starts a FRESH worker for this order, or a refusal.
 *
 * WHY SPAWN RATHER THAN PROMPT A STANDING SESSION. A standing session is pinned to whatever model and
 * effort it happened to be started with -- that is how six sessions ended up on Opus at xhigh with
 * nobody able to say who chose it. A worker started per cause takes the profile the cause deserves, and
 * its context is the prefix plus one task rather than hours of accumulated history it re-sends every
 * turn. Measured in this repository, that prefix is about 6,400 tokens of repo context for a judge
 * worker (CLAUDE.md + agent-practices + the role brief), it caches across workers sharing a role, and it
 * is roughly one xhigh reasoning turn -- so the spawn pays for itself the first time it avoids one.
 *
 * STATELESSNESS IS THE FIT, NOT THE COST. `agent-practices.md` already rules that "the row is the state.
 * Read the row, the PR and the API before acting" -- a session is not supposed to be carrying anything
 * worth keeping. A fresh worker makes that true rather than aspirational.
 * The `--` separates herdr's own flags from the agent's, so everything after it reaches `claude`. The kind comes from the profile: the reviewers are codex and the engineers are claude, and a hardcoded "claude" would start the wrong product for half the org's causes.
 *
 * @param order the order being started
 * @param order.cause the order's cause, which chooses the worker's profile
 * @param name the worker's herdr name
 * @param options the pane, and the optional profile, tier and claimed tree
 * @param options.pane an existing pane at an interactive shell prompt
 *
 * @param [options.override] the profile's model and effort to start with, absent the cause's own
 * @param [options.override.model] the model to start the worker with, when given
 * @param [options.override.effort] the effort to start the worker with, when given
 * @param [options.tier] the Haiku profile of a `tier:haiku` row (a11ign/a11ign#4382), which replaces the cause's profile; the cause must still HAVE one
 * @param [options.claimedWorktree] the claimed row tree this spawn's pane starts in (`ClaimedRow`), which marks a codex worker as an ENGINEER that commits, pushes and opens pull requests rather than a reviewer that reads -- see `AgentLaunch` in `worker-profile.ts`; a claude worker ignores it and a caller with no claim passes nothing
 */
export function spawnInvocation(order: CauseOrder, name: string, options: SpawnInvocationOptions): InvocationResult {
  const { pane, override = {}, tier, claimedWorktree } = options;
  const base = profileFor(order.cause, override);
  if ("refusal" in base) return { refusal: `cannot choose a worker for this order: ${base.refusal}` };
  const profile = tier ?? base;
  return {
    profile,
    args: agentStartArguments(name, profile.kind, { pane: pane, agentTail: agentArguments(profile, claimedWorktree === undefined ? {} : { claimedWorktree }) }),
  };
}

/**
 * The effort a reviewer of this depth is STARTED with, or `undefined` for the profile's own: `light` is low, `normal` is the profile's, `full` is high.
 * @param depth the review depth the order asks for, if any
 */
export function depthEffort(depth: Depth | undefined): string | undefined {
  if (depth === "light") return "low";
  return depth === "full" ? "high" : undefined;
}
