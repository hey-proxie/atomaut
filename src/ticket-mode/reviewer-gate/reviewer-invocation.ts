/**
 * Whether a reviewer may be started for an order, and the agent invocation that starts it (HEY-91).
 *
 * @module
 */

import type { TierProfile } from "../../worker-profile.ts";
import { profileFor, agentArgs } from "../../worker-profile.ts";
import { herdrStartRefusal, herdrReason, agentStartArguments, agentStartArguments as agentStartArgs } from "../../agents/herdr-agents.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import { OUTSIDE, outsideReviewerEnvironment, INSIDE, outsideReviewArguments } from "../../review/review-trust.ts";
import { outsideReviewArguments as outsideReviewArgs } from "../../review/review-trust.ts";
import type { Depth } from "../../review/review-depth.ts";
import { reviewedRepositoryOf, reviewerEnvironment } from "./reviewer-environment.ts";
import { join } from "node:path";
import { homedir } from "node:os";
import { reviewerInstance } from "../../review/review-attribution.ts";
import { reviewCloneOf } from "./review-checkout.ts";
import { readFileSync } from "node:fs";
import { BASE_ENV } from "../../test-host/private-tmp.ts";
import { CLAUDE_REVIEWER_EFFORT, claudeReviewerArgs } from "./claude-reviewer.ts";
import { runTemporaryDirectory } from "../../test-host/session-tmp.ts";

/**
 * The causes whose recipient is the pull request's reviewer, and so the only ones a reviewer INSTANCE is started for.
 * A SIBLING OF `SPAWN_CAUSES`, NEVER A WIDENING OF IT: that list is the engineer pilot's and #1950's 20-clean-cycles
 * counter is running on it, so a reviewer cause added there would start counting as an engineer cycle.
 */
export const REVIEWER_CAUSES = Object.freeze(["draft-awaiting-verdict", "verdict-comment-unreviewed"]);

/**
 * What the reviewer registry records about a started reviewer. `trust` is written ONLY for an OUTSIDE one (#1311), so an inside entry keeps
 * the bytes it always had; an entry with no `trust` is an inside reviewer, which is what every entry written before #1311 is.
 */
export type ReviewerEntry = { spawnedAt: number; trust?: ReviewTrust; };

type SpawnInvocationOptions = { pane: string; override?: { model?: string; effort?: string; }; tier?: TierProfile | null; claimedWorktree?: string; };

/** The instances `wake.ts` STARTED and has not ended: `{ "reviewer-<n>": { spawnedAt } }`. `wake` writes, this reads. */
export const REVIEWER_REGISTRY_FILE = "reviewer-instances.json";

/**
 * The environment the reviewer's pane opens with: the outside reviewer's own, or the inside one's with the checkout.
 * @param session the session the reviewer's pane belongs to
 * @param trust whether the reviewer is inside the org or outside it
 * @param options the environment the inside reviewer is given, and the directory the pane opens in
 * @param options.env the environment the inside reviewer is given, if any
 * @param options.cwd the directory the pane opens in
 * @param options.tmpBase the base of the reviewer's private `TMPDIR`, when the board gives it one
 */
export const paneEnvironment = (session: string, trust: ReviewTrust | undefined, options: { env: Record<string, string> | undefined; cwd: string; tmpBase?: string; }): Record<string, string> =>
  ({ ...testRunsIn(options.tmpBase, session), ...(trust === OUTSIDE ? outsideReviewerEnvironment(session, reviewedRepositoryOf(session)) : reviewerEnvironment(session, options.env, options.cwd)) });

/**
 * Where a test run of the reviewer makes its own directories: in the reviewer's private `TMPDIR`. The run's own default is beside that directory, under `~/.cache`, which the reviewer's sandbox does not let it write,
 * so an Acceptance command that runs the suite died before its first test. PURE.
 * @param tmpBase the base of the reviewer's private `TMPDIR`; none for a reviewer without one, whose test runs keep their default
 * @param session the session the reviewer's pane belongs to
 */
const testRunsIn = (tmpBase: string | undefined, session: string): Record<string, string> => (tmpBase === undefined ? {} : { [BASE_ENV]: runTemporaryDirectory(tmpBase, session) });

/**
 * The refusal when herdr would not start the agent, with codex's trust note when that is the cause.
 * @param session the session herdr would not start
 * @param err herdr's error for the start
 * @param codexConfig reads the codex config's text, or null when it cannot be read
 */
export const startRefusal = (session: string, err: unknown, codexConfig?: () => string | null): string => `${herdrStartRefusal(session, err)}${codexTrustNote(session, err, codexConfig)}`;

/** Where codex reads its trust entries: `$CODEX_HOME/config.toml`, else `~/.codex/config.toml`. */
const codexConfigPath = () => join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "config.toml");

/**
 * WHAT A KEYED REVIEWER'S START REFUSAL IS MISSING when the cause is codex's trust (#3264). herdr answers `agent_not_ready ... is blocked during
 * startup` for a codex that is waiting to be told it may work in a directory, and says nothing of the directory or the file. A worktree resolves
 * its trust to the CLONE's root, so every new keyed clone needs its own entry in the reviewer's codex config; measured on `screenreader-worker#2`,
 * 45 consecutive ticks said `nowhere to go` for 92 minutes before anybody added it. The note is added ONLY when the refusal says it was blocked
 * during startup AND the config has no trusted entry for the clone, so a refusal for any other reason, and a clone that is trusted, read as before.
 * THE PRIMARY'S INSTANCE GETS NONE BECAUSE IT HAS NO DECLARED CLONE ({@link reviewCloneOf} refuses key `""`), not because of a check of its own.
 * The tick does not write the config: it is the reviewer's own authority, and an entry added by a tick is a permission nobody granted.
 * @param session the session whose start herdr refused
 * @param err herdr's error, whose reason decides whether the note applies
 *   @param [read] the config's text, a seam for a test
 * @returns the sentence to append to the refusal, or `""`
 */
function codexTrustNote(session: string, err: unknown, read: () => string | null = readCodexConfig): string {
  const instance = reviewerInstance(session);
  if (instance === null || !/blocked during startup/i.test(herdrReason(err, Number.MAX_SAFE_INTEGER))) return "";
  const cloned = reviewCloneOf(instance.key);
  if ("refusal" in cloned) return "";
  const config = read();
  if (config !== null && codexTrusts(config, cloned.clone)) return "";
  return ` -- codex does not trust \`${cloned.clone}\` yet (${config === null ? `${codexConfigPath()} could not be read` : `${codexConfigPath()} has no trusted entry for it`}): add `
    + `\`[projects."${cloned.clone}"]\` with \`trust_level = "trusted"\` to that file (a worktree resolves trust to the clone's root)`;
}

/**
 * Does `config` hold a `[projects."<dir>"]` table with `trust_level = "trusted"`? Read line by line, because a table's key is a quoted path and
 * the file has no parser here: a header opens the table, any other header closes it, and only a `trust_level` INSIDE it counts.
 * @param config the codex config's text
 * @param dir the clone's path, whose table is looked for
 */
function codexTrusts(config: string, dir: string): boolean {
  let table: string | null = null;
  for (const line of config.split("\n").map((raw) => raw.trim())) {
    table = tableOf(line, table);
    if (table === dir && /^trust_level\s*=\s*["']trusted["']/.test(line)) return true;
  }
  return false;
}

function tableOf(line: string, table: string | null): string | null {
  const header = /^\[projects\.(?:"([^"]*)"|'([^']*)')\]\s*(?:#.*)?$/.exec(line);
  if (header !== null) return header[1] ?? header[2] ?? null;
  return line.startsWith("[") ? null : table;
}

/** The codex config's text, or `null` when it cannot be read (absent is not the same as unreadable, and a note must not claim the first of the second). */
function readCodexConfig() {
  try {
    return readFileSync(codexConfigPath(), "utf8");
  } catch {
    return null;
  }
}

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
 * @param session the session the worker is started in
 * @param pane the pane the worker starts in
 */
export function startInvocation(order: { cause?: string; reviewDepth?: Depth; model?: string; session: string; causeKey?: string; trust?: ReviewTrust; engine?: "claude"; hidden?: string; }, session: string, pane: string): { args: string[]; profile: { kind: string; model: string; effort: string; }; } | { refusal: string; } {
  return order.engine === "claude" ? claudeInvocation(order, session, pane) : codexInvocation(order, session, pane);
}

/** {@link startInvocation} on Codex, with the profile of the cause of `order`, as `session` in `pane`. */
function codexInvocation(order: Parameters<typeof startInvocation>[0], session: string, pane: string): ReturnType<typeof startInvocation> {
  const effort = depthEffort(order.reviewDepth);
  const invocation = spawnInvocation({ ...order, cause: String(order.cause) }, session, { pane, override: { effort, model: order.model } });
  if ("refusal" in invocation) return invocation;
  const sandboxed = invocation.args.some((arg) => arg.startsWith("sandbox_mode="));
  const outside = order.trust === OUTSIDE;
  const cannotReadOnly = invocation.profile.kind !== "codex" || !sandboxed;
  if (outside && cannotReadOnly) {
    return { refusal: `no outside reviewer for "${session}": its profile (${invocation.profile.kind}) cannot be started read-only` };
  }
  return { args: outside ? outsideReviewArgs(invocation.args) : invocation.args, profile: invocation.profile };
}

/** {@link startInvocation} on Claude Code, for `order`'s model, as `session` in `pane`: no outside reviewer is started on it, since only Codex has a read-only sandbox for one. */
function claudeInvocation(order: { model?: string; trust?: ReviewTrust; hidden?: string; }, session: string, pane: string): { args: string[]; profile: { kind: string; model: string; effort: string; }; } | { refusal: string; } {
  if (order.trust === OUTSIDE) return { refusal: `no outside reviewer for "${session}": Claude Code cannot be started read-only` };
  const profile = { kind: "claude", model: order.model ?? "opus", effort: CLAUDE_REVIEWER_EFFORT };
  return { profile, args: agentStartArgs(session, profile.kind, { pane, agentTail: claudeReviewerArgs({ model: profile.model, hidden: order.hidden }) }) };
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
 * @param [options.claimedWorktree] the claimed row tree this spawn's pane starts in (`ClaimedRow`, `pull-request-spawn-orders.ts`), which marks a codex worker as an ENGINEER that commits, pushes and opens pull requests rather than a reviewer that reads -- see `AgentLaunch` in `worker-profile.ts`; a claude worker ignores it and a caller with no claim passes nothing
 */
export function spawnInvocation(order: { cause: string; }, name: string, options: SpawnInvocationOptions): { args: string[]; profile: { kind: string; model: string; effort: string; }; } | { refusal: string; } {
  const { pane, override = {}, tier = null, claimedWorktree } = options;
  const base = profileFor(order.cause, override);
  if ("refusal" in base) return { refusal: `cannot choose a worker for this order: ${base.refusal}` };
  const profile = tier ?? base;
  return {
    profile,
    args: agentStartArguments(name, profile.kind, { pane: pane, agentTail: agentArgs(profile, claimedWorktree === undefined ? {} : { claimedWorktree }) }),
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

/**
 * The first half of a reviewer's start, shared with the async form: the session to start, or the refusal. PURE but for the registry read.
 * #1311: AN ORDER THAT DOES NOT SAY WHETHER ITS PULL REQUEST IS INSIDE IS NOT STARTED. The trust is decided where the order is made (`review-trust.ts`);
 * a spawn that found it missing would be deciding it itself, and it must not be the default.
 * @param order the order to start a reviewer for
 * @param order.session the session the reviewer would be started in
 * @param order.cause the order's cause, when it has one
 * @param order.causeKey the order's cause key, when it carries one
 * @param order.trust whether the pull request is inside the org or outside it
 * @param agents the workspace's agents, by label and status
 * @param registry what this path started and has not ended
 */
export function reviewerToStart(order: { session: string; cause?: string; causeKey?: string; trust?: ReviewTrust; }, agents: { label: string; status: string; }[], registry?: Record<string, ReviewerEntry>): { session: string; } | { refusal: string; } {
  if (order.trust !== INSIDE && order.trust !== OUTSIDE) return { refusal: `no reviewer spawn for "${order.session}": the order does not say whether its pull request is inside the org` };
  const reviewer = spawnableReviewer(order, agents, registry);
  return reviewer;
}

/**
 * May a reviewer instance be started for this order, or why not. THERE IS NO COUNT IN THIS FUNCTION AND NO REFUSAL
 * MAY CITE ONE (#2401, Done-when 2; the chairman ruled the pool follows the pull requests waiting): a start
 * refuses for a NAMED CAUSE -- the order is not for an instance, the label is in use, or the label was started
 * earlier and herdr does not list it now.
 *
 * THE LAST IS WHAT THE OLD PER-TICK LIMIT WAS FOR. A partial workspace list reads every instance as absent, and
 * without a limit a tick would start a SECOND process under every waiting pull request's label. The registry is
 * the tick's own record of what it started, so an instance it started and cannot see is refused rather than
 * duplicated -- a duplicate label makes `route` ambiguous. If the instance really died, the refusal says how to
 * clear it.
 *
 *
 * @param order the order to start a reviewer instance for
 * @param order.session the instance's session, the label herdr names the pane
 * @param [order.cause] the order's cause, which must be a reviewer cause
 * @param [order.causeKey] the order's cause key, when it carries one
 * @param agents the workspace's agents, by label and status
 * @param [registry] what this path started and has not ended
 */
export function spawnableReviewer(order: { session: string; cause?: string; causeKey?: string; }, agents: { label: string; status?: string; }[], registry: Record<string, { spawnedAt: number; }> = {}): { session: string; } | { refusal: string; } {
  if (!isReviewerOrder(order)) {
    return { refusal: `no reviewer spawn: "${order.session}" is not a reviewer instance for a reviewer cause` };
  }
  const holder = agents.find((a) => a.label === order.session);
  if (holder !== undefined) return { refusal: heldRefusal(order.session, holder) };
  const started = registry[order.session];
  if (started !== undefined) return { refusal: startedRefusal(order.session, started) };
  return { session: order.session };
}

function heldRefusal(session: string, holder: { status?: string; }): string {
  return `no reviewer spawn: a workspace labelled "${session}" already exists`
    + `${hasNoAgent(holder) ? ` and holds NO agent (${holder.status}): the teardown closes it after ${REVIEWER_DEAD_AFTER_TICKS} ticks of a COMPLETE listing that shows it so, then the next tick starts a fresh one (#2534)` : ""}`;
}

function startedRefusal(session: string, started: { spawnedAt: number; }): string {
  return `no reviewer spawn: "${session}" was started at ${new Date(started.spawnedAt).toISOString()} `
    + "and herdr does not list it now (a partial workspace list, or the instance died) -- not starting a second "
    + `under the same label; if it died, the teardown clears it after ${REVIEWER_DEAD_AFTER_TICKS} ticks of a COMPLETE `
    + `listing that lacks it (reviewer-absences says where it stands), or delete its key from ${REVIEWER_REGISTRY_FILE} `
    + "now; either way the next tick starts a fresh one";
}

/**
 * A WORKSPACE WITH NO AGENT IN IT (#2534): herdr's `unknown` is its word for a pane where no agent is detected, which
 * is what a codex that EXITED (a self-update, an OOM, a crash) leaves behind. Its label still names the instance, so
 * reading the label as presence kept the pane alive as far as #2465's count and {@link spawnableReviewer} were
 * concerned, and the pull request went unreviewed until a human closed it. `WAKEABLE` already excludes it.
 * @param agent the workspace's agent, as herdr lists it
 * @param agent.status herdr's status for the agent, `unknown` when none is detected
 */
export function hasNoAgent(agent: { status?: string; }) {
  return agent.status === "unknown";
}

/**
 * Is this an order a reviewer INSTANCE may be started for: a reviewer cause addressed to `reviewer-<n>`.
 * Asked before `isPilotOrder` (`wake/pull-request-spawn-orders.ts`), which is the engineer's question and stays exactly as it was.
 * @param order the order to check
 * @param order.session the order's session, the label herdr names the pane
 * @param order.cause the order's cause, when it has one
 */
export function isReviewerOrder(order: { session: string; cause?: string; }) {
  return reviewerInstance(order.session) !== null && REVIEWER_CAUSES.includes(String(order.cause));
}

/**
 * How many CONSECUTIVE complete listings must lack a registered reviewer, under a pull request that is still open,
 * before it is called dead (#2465). A tick is two minutes, so this is about six: past a workspace that is between
 * being created and being listed, and short enough that a dead reviewer costs minutes and not the seven hours it
 * cost on 2026-09-25.
 */
export const REVIEWER_DEAD_AFTER_TICKS = 3;
