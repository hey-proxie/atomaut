import { flagValue } from "../lib/cli-flags.ts";
import type { TierProfile } from "../worker-profile.ts";
import { isOneShotOrder } from "../sessions/orchestrator-one-shot.ts";
import { isCeoOneShotOrder } from "../sessions/ceo-one-shot.ts";
import { SPARE_FAMILIES, familyMember } from "../pulls/arm-pr.ts";
import { herdrReason, openPane, closedNote } from "../agents/herdr-agents.ts";
import { SPAWN_CAUSES, spareForOtherRow } from "./exit-and-limits.ts";
import { defaultRun } from "../reviewer/reviewer-gate-sync.ts";
import { spawnInvocation } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
export { spawnInvocation, REVIEWER_CAUSES } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
export { reviewerEnvironment, reviewerTokenDirectory, REVIEWER_TOKEN_REFRESH_SECONDS, APP_TOKEN_SCRIPT, APP_TOKEN_MINT_TIMEOUT_MS, reviewerAppOf, reviewedRepositoryOf, REVIEW_CHECKOUT_ROOT, reviewCheckoutPath } from "../ticket-mode/reviewer-gate/reviewer-environment.ts";
import { engineerRoles } from "../ticket-mode/seat-prompt/delivered-text.ts";
import type { ClaimedRow } from "../ticket-mode/seat-prompt/delivered-text.types.ts";
import { isRegularFile, whyNoBrief, whyNoHost } from "./pull-request-spawn-orders/spawn-preconditions.ts";
import { spawnEnvironment } from "./pull-request-spawn-orders/spawn-environment.ts";
export { engineerBriefAbsolute, engineerRoles } from "../ticket-mode/seat-prompt/delivered-text.ts";
export type { ClaimedRow } from "../ticket-mode/seat-prompt/delivered-text.types.ts";
export { whyNoBrief, whyNoHost } from "./pull-request-spawn-orders/spawn-preconditions.ts";
export { spawnEnvironment, WORKERS_GH_CONFIG_DIR } from "./pull-request-spawn-orders/spawn-environment.ts";
import { rowRefOfOrder } from "./pull-request-spawn-orders/order-row-ref.ts";
export { rowRefOfOrder } from "./pull-request-spawn-orders/order-row-ref.ts";
import type { ClaimRefused, SpawnClaimer, ToolchainGate } from "./pull-request-spawn-orders/spawn-seams.ts";
export type { ClaimRefused, SpawnClaimer, ToolchainGate } from "./pull-request-spawn-orders/spawn-seams.ts";
import { isPullRequestSpawnOrder, spareLabelForRow, spawnableRole } from "./pull-request-spawn-orders/spawn-role-choice.ts";
export { isPullRequestSpawnOrder, spareLabelForRow, spawnableRole } from "./pull-request-spawn-orders/spawn-role-choice.ts";

/**
 * `ineligibleReason`, NARROWED TO THE ORDER'S OWN ROW for a ready-row offer (agent-org#459): an instance of the spare family is offered the row it was
 * NAMED for ({@link spareLabelForRow}) and no other, so every other row reaches the spawn path and is started on a FRESH worker.
 *
 * MEASURED 2026-10-09 (`journalctl --user -u a11ign-work-tick`): `worker-4466` was started for its own row, never claimed one, and was prompted five times
 * for five other rows -- `(no clear)` each time -- before the teardown ended it at 09:47. {@link engineerEligibility} refuses a spare once it HAS held a
 * row (#2407), so one that held none was eligible for every order, `route` found it before the spawn path was asked, and each row it was offered was a
 * cause key spent on a session that was not going to claim it. Eligibility is built once per tick and knows no row, so the row-blind half stays there
 * and this is the half that needs the order.
 *
 * THE ORDER'S OWN SPARE STILL GETS ITS ORDER: an instance whose first prompt was refused sits idle waiting for exactly this (`withSpareInstances`). A
 * label that is not in the family (a standing seat, a roster address) is asked as before, and so is any order this does not read as a ready row.
 *
 * #832, #914: a one-shot run (orchestrator or ceo) is offered to its own row's seat only, never to an idle standing engineer: that seat would be briefed as an engineer and refused the lane.
 * @param order `causeKey` names the row and its tracker ({@link rowRefOfOrder})
 * @param order.session the session the order is addressed to
 * @param order.causeKey the cause's key, which names the row and its tracker ({@link rowRefOfOrder})
 * @param [order.cause] the order's cause, when it carries one
 * @param [ineligibleReason] the pool's, asked for a label this lets through; `undefined` is "none refused", as in {@link route}
 * @param [families] the roster's spare families, a parameter so a test can hand it a fixture
 */
export function ownRowOnly(order: { session: string; causeKey: string; cause?: string; }, ineligibleReason?: (label: string) => string | null,
  families: readonly { prefix: string; from: number; }[] = SPARE_FAMILIES): ((label: string) => string | null) | undefined {
  const ref = isPilotOrder(order) ? rowRefOfOrder(order) : null;
  const oneShot = isOneShotOrder(order) || isCeoOneShotOrder(order);
  if (ref === null) return oneShot ? () => "a one-shot run names no row, so no seat is its own" : ineligibleReason;
  const own = spareLabelForRow({ row: ref.number, key: ref.key, families });
  return (label) => {
    if (oneShot && label !== own) return `a one-shot run is for ${own ?? "its own row's seat"} only`;
    const member = label === own ? null : familyMember(label, families);
    return member === null ? ineligibleReason?.(label) ?? null : spareForOtherRow(member);
  };
}

/**
 * The roster this run offers work to: `--roster=a,b` when given, otherwise every engineer role in `sessions.json`.
 *
 * @param argv the tick's command-line arguments, from which `--roster=a,b` is read
 * @param [path] the roster file, for a test
 */
export function rosterFrom(argv: string[], path?: string | URL): string[] {
  const flagged = flagValue(argv, "roster");
  return flagged === undefined ? engineerRoles(path) : flagged.split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * At most this many processes started per tick.
 *
 * ONE, because a pilot that can start three processes on a bad tick is not a pilot -- and the bad tick is
 * the cheap one to imagine: `readAgents` answers with a partial workspace list, every engineer reads as
 * absent, and a tick carrying several `ready-row-unclaimed` orders starts a process for each. The cap
 * makes that cost one process and one line of output instead of the roster.
 *
 * NOT A CAP ON CAPACITY, and the distinction is `ceo`'s own: *"the cap is CLAIMABLE ROWS, never capacity"*.
 * This is a cap on how fast the pilot may act, not on how many engineers the org may have.
 */
export const MAX_SPAWNS_PER_TICK = 1;

export { START_BUDGET_DEFERRED, START_BUDGET_MS, startBudgetOf } from "./pull-request-spawn-orders/start-budget.ts";

/**
 * Is this order one the pilot may start a process for at all?
 *
 * ASKED SEPARATELY FROM `spawnableRole`, AND THE REASON IS THE REFUSAL TEXT RATHER THAN THE LOGIC. Every
 * order `route` cannot place reaches the spawn path, and most of them never could be spawned for: an
 * authored handoff addressed to `product-manager`, a reviewer's draft, a `lane:ceo` row. Appending *"no
 * spawn: the pilot covers the engineer pool"* to those refusals would add a sentence about a mechanism that
 * was never a candidate to the one line an operator reads when a real delivery failed -- measured while
 * building this: two existing assertions about a stalled inbox broke on exactly that noise, and they were
 * right to. So a non-candidate order reports what `route` said and nothing more, and the pilot's own
 * refusals are reserved for orders it could genuinely have taken.
 * #832: a one-shot orchestrator run is a pilot order too (it is started, claimed and ended the way an engineer's is), and its cause is asked here and never added to `SPAWN_CAUSES`.
 * @param order the order, addressed to the engineer pool or not
 * @param order.session the session the order is addressed to
 * @param order.cause the order's cause, when it carries one
 * @param order.causeKey the cause's key, which names the row and its tracker
 */
export function isPilotOrder(order: { session: string; cause?: string; causeKey?: string; }) {
  return order.session === "engineers" && (SPAWN_CAUSES.includes(String(order.cause)) || isOneShotOrder(order) || isCeoOneShotOrder(order)
    || isPullRequestSpawnOrder(order));
}


/**
 * Does this order ask for a fresh engineer ABOVE the pilot's pace limits (#4524, the chairman, 2026-10-09)?
 *
 * `work-gate` puts `startFresh: true` on the order of a row the CHAIRMAN labelled `priority:chairman` (`isChairmanRow`, which has already ignored
 * the label from anyone else). Until this read it, the field was half a change: the gate said "start one" and nothing in the spawner listened, so
 * #4588 sat on `UNDELIVERED ... no engineer is idle and allowed to claim` for five ticks. ONLY A PILOT ORDER QUALIFIES -- the flag on an order
 * `isPilotOrder` refuses buys nothing -- and it lifts exactly the two PACE limits: {@link MAX_SPAWNS_PER_TICK} and {@link hostLoadRefusal}. It
 * lifts none of the SAFETY checks (the memory floor, the claim's own eligibility, an address that already holds a process), and the address is
 * named for the row ({@link spareLabelForRow}), so the start is at most ONE per row however many ticks offer it.
 * @param order the order, which carries the chairman's flag when it has one
 * @param order.session the session the order is addressed to
 * @param order.cause the order's cause, when it carries one
 * @param order.startFresh whether the chairman's row asks for a fresh engineer
 */
export function startsFresh(order: { session: string; cause?: string; startFresh?: boolean; }): boolean {
  return order.startFresh === true && isPilotOrder(order);
}


/** The seams and the agents and roles the spawn runs through: `agents` and `roster` are required, the rest default as in production. */
type SpawnWorkerOptions = {
  agents: { label: string; status: string; }[]; roster: string[];
  run?: (args: string[]) => string; env?: Record<string, string>; drained?: readonly string[]; isFile?: (path: string) => boolean;
  claimable?: (order: { causeKey: string; startFresh?: boolean; }) => string | null; claimer?: SpawnClaimer;
  memory?: () => string | null; claimRefused?: ClaimRefused; toolchain?: ToolchainGate;
};

/**
 * Start a fresh process for an engineer role that has none, and return the address it answers to.
 *
 * THE CALLER `spawnInvocation` NEVER HAD. Everything it needs beyond the invocation itself is here: the
 * name (a roster role, per `spawnableRole`), the claim (`claimer`), the pane (`openPane`), and the teardown
 * (`closedNote`, `SpawnClaimer.release`).
 *
 * THE ROW IS CLAIMED BEFORE ANY PANE EXISTS (#2405, `ceo`'s ruling on the chairman's message). The claim creates
 * the row's worktree, and the pane starts in it -- so the engineer's first directory is the one it builds in. A
 * REFUSED CLAIM IS AN ANSWER, NOT A FAILURE: someone took the row first, no pane is opened, nothing is registered
 * and no `spare-cycles` line is written, and the next tick offers the next row. A FAILURE AFTER THE CLAIM landed
 * (the workspace will not open, the agent will not start) RELEASES IT, or the row would sit claimed by a role with
 * no process, which nothing reads as a fault.
 *
 * IT DOES NOT PROMPT. `deliver` does, through the same `addressed(...)` call every other delivery uses, so
 * a spawned session is told who it is by the same line that tells a standing one -- and a spawn whose
 * prompt is refused leaves a live, idle session the next tick routes to normally.
 *
 *
 *
 *
 *
 *   `memory` says why a NEW process must not start on this host now, or `null` -- see {@link spawnMemoryGate} (#2508);
 *   `claimable` says why the CLAIM would refuse this order's row, or `null` -- see {@link spawnClaimability};
 *   `claimer` claims the row for the role about to start -- see {@link spawnClaimer}. With none, the pane opens
 *   in herdr's default directory and nothing is claimed (the pre-#2405 spawn, kept for a caller that has no claim)
 * `order.as` (#4630) is a restart: the address is the ended worker's own, which no roster pick may change, and the claim is its existing one. `whyNoSpawn` is asked after the role and before the pane, because a pane is the first thing this opens and no instance is created to be refused and sit idle (#2324). The precheck reads open pull requests only; the claim also refuses for a row already `in-progress` (#4524), which only it can say.
 * @param order the order to spawn for
 * @param order.session the session the order is addressed to
 * @param order.causeKey the cause's key, which names the row and its tracker
 * @param order.cause the order's cause, when it carries one
 * @param order.title the title of the row, when it has one
 * @param order.replaces the branches the order replaces, when it names any
 * @param order.as the address a restart answers to, when it is one
 * @param order.startFresh whether the chairman's row asks for a fresh engineer
 * @param options the seams the spawn runs through: `agents`, `roster`, `run`, `env`, `drained`, `isFile`, `claimable`, `claimer`, `memory`, `claimRefused` and `toolchain`
 * @param options.agents the agents running now, by label and status
 * @param options.roster the engineer roles, in the order they are offered work
 * @param options.run the herdr call the spawn runs
 * @param options.env the pane's environment, which defaults to {@link spawnEnvironment}
 * @param options.drained the roles the drain holds back now
 * @param options.isFile whether a path is a regular file, a parameter so a test can hand it a fixture
 * @param options.claimable says why the claim would refuse the order's row, or null
 * @param options.claimer claims the row for the role about to start
 * @param options.memory says why a new process must not start on this host now, or null
 * @param options.claimRefused says what the claim's refusal was, for the order's row
 * @param options.toolchain the gate on a claimed tree

 */
export function spawnWorker(order: { session: string; causeKey: string; cause?: string; title?: string; replaces?: { branch: string; }[]; as?: string; startFresh?: boolean; }, options: SpawnWorkerOptions): { label: string; workspace: string; profile: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow; } | { refusal: string; } {
  const { run = defaultRun, env = spawnEnvironment(), claimer, claimRefused, toolchain, isFile = isRegularFile } = options;
  const role = roleOrRefusal(order, options);
  if ("refusal" in role) return role;
  const unhosted = whyNoHost(env, isFile);
  if (unhosted !== null) return { refusal: `no spawn: ${unhosted}` };
  const unbriefed = whyNoBrief(isFile);
  if (unbriefed !== null) return { refusal: `no spawn: ${unbriefed}` };
  const claimed = claimer?.claim(order, role.role, env);
  if (claimed !== undefined && "refusal" in claimed) return claimRefusal(order, claimed.refusal, claimRefused);
  return spawnAfterClaim(order, { role: role.role, env, claimed, run, claimer, toolchain });
}

function roleOrRefusal(order: Parameters<typeof spawnWorker>[0], options: SpawnWorkerOptions): { role: string; } | { refusal: string; } {
  const { agents, roster, drained = [], memory, claimable } = options;
  const role = order.as === undefined ? spawnableRole(order, agents, { roster, drained }) : { role: order.as };
  if ("refusal" in role) return role;
  const unspawnable = whyNoSpawn(order, { memory, claimable });
  if (unspawnable !== null) return { refusal: `no spawn: ${unspawnable}` };
  return role;
}

function claimRefusal(order: Parameters<typeof spawnWorker>[0], refusal: string, claimRefused: ClaimRefused | undefined): { refusal: string; } {
  claimRefused?.(order, refusal);
  return { refusal: `no spawn: ${refusal}` };
}

/** Everything the post-claim spawn needs beyond the order: the roster role, the pane's environment, the claim, and the seams it runs through. */
type AfterClaim = { role: string; env: Record<string, string>; claimed: ClaimedRow | undefined; run: (args: string[]) => string; claimer?: SpawnClaimer; toolchain?: ToolchainGate; };

/**
 * Everything after the claim: the toolchain gate (#1169), the pane, the invocation, and the start itself -- a refusal
 * at any step is undone like every refusal after the claim, so the row is free again and the next tick asks once more.
 * `openPane` closes a workspace it opened and could not use, so only the claim is left to undo when it refuses.
 * @param order the order to spawn for
 * @param after the roster role, the environment, the claim and the seams
 * @returns the started worker, or the refusal with the claim released and any workspace closed
 */
function spawnAfterClaim(order: Parameters<typeof spawnWorker>[0], after: AfterClaim): { label: string; workspace: string; profile: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow; } | { refusal: string; } {
  const { role, env, claimed, run } = after;
  const gated = toolchainRefusal(order, after);
  if (gated !== null) return { refusal: unwindSpawn(after, gated) };
  const pane = openPane(run, role, { env: env, cwd: claimed?.worktree });
  if ("refusal" in pane) return { refusal: unwindSpawn(after, pane.refusal) };
  return startInPane(order, after, pane);
}

/**
 * agent-org#1169: A CLAIMED TREE IS NOT HANDED TO ITS WORKER UNTIL `typescript` RESOLVES FROM IT. Only a caller that passes a gate asks (`worktree.rebuildCheck`, ON);
 * a refusal here is undone like every refusal after the claim, so the row is free again and the next tick asks once more.
 * @param order the order to spawn for
 * @param after the claim and the toolchain gate
 * @returns the refusal to undo, or null when the claimed tree is ready
 */
function toolchainRefusal(order: Parameters<typeof spawnWorker>[0], after: AfterClaim): string | null {
  const { claimed, toolchain } = after;
  const unready = toolchain !== undefined && claimed !== undefined ? toolchain.reason(claimed.worktree, claimed.install) : null;
  if (toolchain === undefined || unready === null) return null;
  toolchain.refused(order, unready);
  return `no spawn: ${unready}`;
}

/**
 * The invocation of the role in its pane, started with `run`: the refusal of whichever step failed, undone like every refusal after the claim, or the started worker.
 * @param order the order to spawn for
 * @param after the claim and the seams
 * @param pane the pane the role opened, and its workspace
 * @param pane.pane the pane's id
 * @param pane.workspace the workspace the pane is in
 * @returns the started worker, or the refusal with the claim released and the workspace closed
 */
function startInPane(order: Parameters<typeof spawnWorker>[0], after: AfterClaim, pane: { pane: string; workspace: string; }): { label: string; workspace: string; profile: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow; } | { refusal: string; } {
  const { role, claimed, run, claimer } = after;
  const seam = invocationSeamOf(order, claimed, claimer);
  const invocation = spawnInvocation({ ...order, cause: seam.cause }, role, { pane: pane.pane, override: {}, tier: seam.tier, claimedWorktree: claimed?.worktree });
  if ("refusal" in invocation) return { refusal: unwindSpawn(after, invocation.refusal, pane.workspace) };
  const refused = startedOrWhy(run, invocation.args, role);
  if (refused !== null) return { refusal: unwindSpawn(after, refused, pane.workspace) };
  return { label: role, workspace: pane.workspace, profile: invocation.profile, claimed };
}

/**
 * Starts the role's process with `run`: the reason herdr refused it, or null when it started.
 * @param run the herdr call
 * @param args the arguments that start the agent
 * @param role the role being started
 */
function startedOrWhy(run: (args: string[]) => string, args: string[], role: string): string | null {
  try {
    run(args);
    return null;
  } catch (err) {
    return `herdr refused to start "${role}" (${herdrReason(err)})`;
  }
}

/**
 * The refusal of a spawn after its claim, undone: the workspace it opened is closed, and the claim is released.
 * @param after the claim, the role and the seams
 * @param refusal the refusal the spawn returned
 * @param workspace a workspace this spawn opened, to close with it
 * @returns the refusal, with what was undone said after it
 */
function unwindSpawn(after: AfterClaim, refusal: string, workspace?: string): string {
  const { role, env, claimed, run, claimer } = after;
  return `${refusal}${workspace ? closedNote(run, workspace) : ""}` + `${claimed && claimer ? claimer.release(claimed, role, env) : ""}`;
}

/**
 * The cause and tier the invocation declares: a ONE-SHOT RUN IS STARTED ON THE ENGINEER PILOT'S PROFILE
 * (`ready-row-unclaimed`: sonnet/high, the row's `Tier: sonnet`) -- a spawn address and not a gate cause, so
 * `cause-declaration.ts` declares no profile for it. A claimed row runs under the tier's profile or `null`.
 * @param order the order to spawn for
 * @param claimed the row the claim took, or `undefined`
 * @param claimer the claimer that took it, when the caller has one
 * @returns the cause the invocation declares, and the tier's profile or `null`
 */
function invocationSeamOf(order: Parameters<typeof spawnWorker>[0], claimed: ClaimedRow | undefined, claimer?: SpawnClaimer): { cause: string; tier: TierProfile | null; } {
  const oneShot = isOneShotOrder(order) || isCeoOneShotOrder(order);
  return { cause: oneShot ? SPAWN_CAUSES[0] : String(order.cause), tier: claimed === undefined ? null : claimer?.tier?.(claimed) ?? null };
}

/**
 * Why a NEW engineer process must not start for this order, or `null`: the host's memory first (#2508), then the claim's
 * own refusal. BOTH ARE ASKED BEFORE THE CLAIM IS MADE, because a claim creates a worktree and a spawn refused for either
 * reason must leave nothing behind; the memory first because it is one file read where the claim's precheck reaches
 * `gh`. A refusal here is offered again next tick. An absent seam is no refusal (a caller with no claim, a test).
 * @param order the order to spawn for
 * @param order.causeKey the cause's key, which names the row and its tracker
 * @param order.startFresh whether the chairman's row asks for a fresh engineer
 * @param seams the memory gate and the claim's precheck, when the caller has them
 * @param seams.memory says why a new process must not start on this host now, or null
 * @param seams.claimable says why the claim would refuse the order's row, or null
 */
function whyNoSpawn(order: { causeKey: string; startFresh?: boolean; }, { memory, claimable }: { memory?: () => string | null; claimable?: (order: { causeKey: string; startFresh?: boolean; }) => string | null; }): string | null {
  return memory?.() ?? claimable?.(order) ?? null;
}

