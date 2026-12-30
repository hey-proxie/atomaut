// @ts-check

/**
 * The start of a reviewer: its pane opened in its checkout, and its agent started there. Every step answers a promise, since it runs on the board's thread (ADR 0016).
 *
 * The checkout, its dependencies, the diff, the removal, the token and the real programs are in `reviewer-start-async/`, and the parts that run no program in `reviewer-start-steps.ts`.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import { firstLine, herdrRunAsync } from "../../agents/herdr-agents.ts";
import { closedNoteAsync } from "../../herdr-agents/close-workspace.ts";
import { openPaneAsync } from "../../herdr-agents/open-pane.ts";
import { OUTSIDE } from "../../review/review-trust.ts";
import { runTemporaryName } from "../../test-host/session-temporary.ts";
import type { MemoryFolderPlace } from "../memory-folder/place.types.ts";
import { claudeReviewerEnvironment,prepareClaudeReviewer } from "./claude-reviewer.ts";
import type { ReviewRefusal } from "./review-tree/review-checkout.types.ts";
import { paneEnvironment, startInvocation } from "./reviewer-invocation.ts";
import type { WorkspaceAgent } from "./reviewer-invocation.types.ts";
import { reviewerToStart } from "./reviewer-invocation/may-start.ts";
import { startRefusal } from "./reviewer-invocation/start-refusal.ts";
import type { InvocationRun,PaneAgent, PaneSpawn, ScopePane, SpawnAnswer, SpawnOrder, SpawnReviewerOptions } from "./reviewer-start-async.types.ts";
import { mintedRefusal } from "./reviewer-start-steps.ts";

/**
 * Start a reviewer instance for `order.session` -- a workspace labelled with that name, opened IN its checkout, and
 * an agent started in it with the profile of the order's cause -- and answer the address it answers to, or why it was not started.
 * No role, no drain and no claim precheck, because a reviewer holds no row.
 *
 * THE ENVIRONMENT IS ALWAYS what `reviewerEnvironment` answers, with `env` laid over it key by key (#2498): a caller's `env` used to REPLACE it,
 * so a caller that named one variable started a pane with no session name and its verdicts posted UNSIGNED.
 *
 * A11-303: A REVIEWER IS GIVEN A PRIVATE `TMPDIR` WHEN THE BOARD GIVES IT A BASE (`tmpBase`, `openPaneAsync`). Its acceptance and mutation runs wrote into the host's `/tmp` (884 entries in two hours); the directory is
 * `<tmpBase>/run-t-<session>`, which the board's sweep removes once herdr no longer lists the reviewer. The sandbox lets a codex reviewer write to the directory its `TMPDIR` names, so no `writable_roots` entry is needed.
 *
 * A11-1348: THE TOKEN IS IN THE TREE BEFORE THE PANE OPENS, so the reviewer reads it and never the key. An outside reviewer has no app.
 *
 * @param order the run order
 * @param order.session the reviewer's session, which names its pane and checkout
 * @param order.cause what caused the start, when given
 * @param order.causeKey the key of that cause, when given
 * @param order.reviewDepth how deep the review goes, when given
 * @param order.model the model the reviewer runs, when given
 * @param order.trust whether the reviewer is inside or outside the trust boundary
 * @param agents the agents already running, by label and status
 * @param options the herdr run, the pane's environment and folder, and the readers the start needs
 * @param options.run runs herdr; the async herdr by default
 * @param options.env the environment the reviewer's pane is given
 * @param options.cwd the folder the reviewer starts in
 * @param options.tmpBase the folder the pane's scratch files go in
 * @param options.memoryFolders the memory folders' place (HEY-487), of which an inside reviewer gets one
 * @param options.registry the reviewer entries the config holds, by session
 * @param options.codexConfig reads the Codex config, or null when there is none
 * @param options.token mints the reviewer's token in a tree; answers why it could not be made, or null when it is in the tree
 * @param options.claudeReady checks, for a review on Claude Code (HEY-397), that its sandbox works and trusts the tree; answers why it cannot, or null
 * @param options.searchHook gives the reviewer its refusal of a wide search (HEY-482); none when absent
 * @param options.scopePane puts the opened pane in its scope before the agent starts (HEY-553); none when absent
 */
export async function spawnReviewerAsync(order: SpawnOrder, agents: WorkspaceAgent[],
  { run = herdrRunAsync, env, cwd, registry, codexConfig, token, tmpBase, memoryFolders, claudeReady = prepareClaudeReviewer, searchHook, scopePane }: SpawnReviewerOptions): Promise<SpawnAnswer> {
  const start = reviewerToStart(order, agents, registry);
  if ("refusal" in start) return start;
  const unready = order.engine === "claude" ? await claudeReady(cwd) : null;
  if (unready !== null) return { refusal: `no reviewer spawn for "${start.session}": ${unready}` };
  return spawnPaneAsync({ order, session: start.session, run, env, cwd, tmpBase, memoryFolders, codexConfig, token, searchHook, scopePane });
}

async function spawnPaneAsync({ order, session, run, env, cwd, tmpBase, memoryFolders, codexConfig, token, searchHook, scopePane }: PaneSpawn): Promise<SpawnAnswer> {
  const minted = token === undefined || order.trust === OUTSIDE ? null : await token(cwd);
  if (minted !== null) return mintedRefusal(session, minted);
  const claude = order.engine === "claude" ? claudeReviewerEnvironment({ checkout: cwd, hidden: order.hidden }) : {};
  const memory = writableMemory(order.trust, memoryFolders);
  const pane = await openPaneAsync(run, session, { env: { ...paneEnvironment(session, order.trust, { env, cwd, tmpBase }), ...claude }, cwd: cwd, tmpBase, ...(memory !== undefined && { memory }) });
  if ("refusal" in pane) return pane;
  await scopeBeforeStart(scopePane, session, pane.pane);
  const hook = await searchHook?.({ engine: order.engine ?? "codex", checkout: cwd, session });
  return startPaneAgentAsync({ order: { ...order, searchHook: hook, memoryFolder: madeMemoryFolder(memory, session) }, session, run, codexConfig, pane: pane.pane, workspace: pane.workspace });
}

/**
 * Put the opened pane in its scope before anything starts in it, so that all the agent starts is charged to the reviewer and not to herdr (HEY-553). A scope that cannot be made never stops a review: the sweep tries again.
 * @param scopePane what scopes the pane, or undefined for a caller that scopes none
 * @param session the reviewer's session, which names its scope
 * @param pane the opened pane
 */
async function scopeBeforeStart(scopePane: ScopePane | undefined, session: string, pane: string): Promise<void> {
  try {
    await scopePane?.(session, pane);
  } catch (error) {
    process.stderr.write(`${session}: run scope not made (${firstLine(error)}); the run is not in a scope\n`);
  }
}

/**
 * The place of a reviewer's memory folder: none for an outside one, whose sandbox writes nothing.
 * @param trust whether the pull request is inside the org or outside it
 * @param place the memory folders' place
 */
function writableMemory(trust: SpawnOrder["trust"], place: MemoryFolderPlace | undefined): MemoryFolderPlace | undefined {
  return trust === OUTSIDE ? undefined : place;
}

/**
 * The memory folder the pane of `session` was given, or undefined when it has none.
 * @param place the memory folders' place, for a reviewer that gets one
 * @param session the reviewer's session, which names its folder
 */
function madeMemoryFolder(place: MemoryFolderPlace | undefined, session: string): string | undefined {
  if (place === undefined) return undefined;
  const folder = join(place.base, runTemporaryName(session));
  return existsSync(folder) ? folder : undefined;
}

async function startPaneAgentAsync({ order, session, run, codexConfig, pane, workspace }: PaneAgent): Promise<SpawnAnswer> {
  const invocation = startInvocation(order, session, pane);
  if ("refusal" in invocation) return { refusal: `${invocation.refusal}${await closedNoteAsync(run, workspace)}` };
  const failed = await runInvocationAsync({ run, args: invocation.args, session, codexConfig, workspace });
  if (failed !== null) return failed;
  return { label: session, workspace, profile: invocation.profile };
}

async function runInvocationAsync({ run, args, session, codexConfig, workspace }: InvocationRun): Promise<ReviewRefusal | null> {
  try {
    await run(args);
    return null;
  } catch (error) {
    return { refusal: `${startRefusal(session, error, codexConfig)}${await closedNoteAsync(run, workspace)}` };
  }
}
