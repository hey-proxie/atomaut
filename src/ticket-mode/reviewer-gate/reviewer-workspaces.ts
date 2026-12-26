/**
 * Closing the herdr workspaces a reviewer holds (HEY-91).
 *
 * @module
 */

import { firstLine } from "../../agents/herdr-agents.ts";
import type { AsyncTeardownDependencies, TeardownDependencies, AsyncHerdrRun, HerdrRun } from "./reviewer-workspaces.types.ts";

/**
 * {@link closeReviewer} without holding the loop: the same listing, the same closes in the same order, the same warnings and answer, over an async runner.
 * @param session the reviewer instance's label
 * @param dependencies the async herdr runner and the warning writer
 * @param dependencies.run the async herdr runner, given its arguments and returning its output
 * @param dependencies.warn the writer of each warning
 */
export async function didCloseReviewerAsync(session: string, dependencies: AsyncTeardownDependencies): Promise<boolean> {
  const ids = await workspaceIdsOfAsync(dependencies.run, session);
  if (ids.length === 0) {
    dependencies.warn(noWorkspaceWarning(session));
    return false;
  }
  const failed: string[] = [];
  for (const id of ids) if (!await closeWorkspaceAsync(session, id, dependencies)) failed.push(id);
  if (ids.length > 1) dependencies.warn(manyWorkspacesWarning(session, ids, failed.length));
  return failed.length === 0;
}

const noWorkspaceWarning = (session: string) => `reviewer teardown: "${session}" is finished but no workspace is listed under its label -- left running.`;

const manyWorkspacesWarning = (session: string, ids: string[], failed: number) => `reviewer teardown: "${session}" held ${ids.length} workspaces (${ids.join(", ")}); ${ids.length - failed} closed.`;

const closeWorkspaceArguments = (id: string) => ["--session", "org", "workspace", "close", id];

const notClosedWarning = (session: string, id: string, error: unknown) => `reviewer teardown: "${session}" (${id}) could not be closed (${firstLine(error)}) -- retried next tick.`;

/**
 * {@link closeWorkspace} over an async runner.
 * @param session the reviewer instance's label
 * @param id the workspace to close
 * @param dependencies the async herdr runner and the warning writer
 * @param dependencies.run the async herdr runner, given its arguments and returning its output
 * @param dependencies.warn the writer of each warning
 */
async function closeWorkspaceAsync(session: string, id: string, dependencies: AsyncTeardownDependencies) {
  try {
    await dependencies.run(closeWorkspaceArguments(id));
    return true;
  } catch (error) {
    dependencies.warn(notClosedWarning(session, id, error));
    return false;
  }
}

/**
 * Close EVERY workspace under one reviewer instance's label; `false`, with a warning, when none was found or any would not close.
 * Two workspaces under one label are both the instance's: closing neither left the
 * pull request's teardown "left running" on every tick for as long as they lived. Each close is tried even after one fails, so a
 * retry has less to do, and the instance stays registered until all are gone.
 * @param session the reviewer instance's label
 * @param dependencies the herdr runner and the warning writer
 * @param dependencies.run the herdr runner, given its arguments and returning its output
 * @param dependencies.warn the writer of each warning
 */
export function closeReviewer(session: string, dependencies: TeardownDependencies) {
  const ids = workspaceIdsOf(dependencies.run, session);
  if (ids.length === 0) {
    dependencies.warn(noWorkspaceWarning(session));
    return false;
  }
  const failed = ids.filter((id) => !closeWorkspace(session, id, dependencies));
  if (ids.length > 1) dependencies.warn(manyWorkspacesWarning(session, ids, failed.length));
  return failed.length === 0;
}

/**
 * One `workspace close`; `false`, with a warning, when it would not.
 * @param session the reviewer instance's label
 * @param id the workspace to close
 * @param dependencies the herdr runner and the warning writer
 * @param dependencies.run the herdr runner, given its arguments and returning its output
 * @param dependencies.warn the writer of each warning
 */
function closeWorkspace(session: string, id: string, dependencies: TeardownDependencies) {
  try {
    dependencies.run(closeWorkspaceArguments(id));
    return true;
  } catch (error) {
    dependencies.warn(notClosedWarning(session, id, error));
    return false;
  }
}

/**
 * Where every live workspace under a label is -- `[]` when there is none or the listing could not be read. `workspace close`
 * takes an id, so a caller that must end a label ends each id it names ({@link closeReviewer}).
 * @param run the herdr runner, given its arguments and returning its output
 * @param label the reviewer instance's label
 */
export function workspaceIdsOf(run: HerdrRun, label: string): string[] {
  try {
    return idsListedUnder(run(WORKSPACE_LIST_ARGS), label);
  } catch {
    return [];
  }
}

/**
 * {@link workspaceIdsOf} over an async runner.
 * @param run the async herdr runner, given its arguments and returning its output
 * @param label the reviewer instance's label
 */
export async function workspaceIdsOfAsync(run: AsyncHerdrRun, label: string): Promise<string[]> {
  try {
    return idsListedUnder(await run(WORKSPACE_LIST_ARGS), label);
  } catch {
    return [];
  }
}

const WORKSPACE_LIST_ARGS = ["--session", "org", "workspace", "list"];

/**
 * The ids of the workspaces `raw` (herdr's `workspace list` answer) lists under `label`. Throws when `raw` is not JSON. PURE.
 * @param raw the text herdr answers the workspace listing with
 * @param label the reviewer instance's label
 */
function idsListedUnder(raw: string, label: string): string[] {
  const list = JSON.parse(raw)?.result?.workspaces;
  return (Array.isArray(list) ? list : []).filter((w) => w.label === label && typeof w.workspace_id === "string").map((w) => w.workspace_id);
}
