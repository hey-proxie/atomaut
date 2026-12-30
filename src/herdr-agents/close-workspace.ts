/** Closing a workspace that a half-started spawn opened, and the clause that says what happened. */
import type { HerdrRun, HerdrRunAsync, SessionOption } from "../agents/herdr-agents.types.ts";
import { herdrReason } from "./herdr-refusals.ts";
import { ORG_SESSION } from "./org-session.ts";

/**
 * Close a workspace this tick opened, and say so in the same breath as whatever failed.
 *
 * THIS TEARDOWN IS FOR A HALF-STARTED SPAWN; A FINISHED INSTANCE IS ENDED BY `endFinishedSpares`. A
 * workspace whose agent started IS the role's workspace while its row is open -- its label is the role's own
 * name, so `route` finds it and follow-up causes reach it. Only the window between `workspace create` and a
 * successful `agent start` leaves a pane nobody will ever use, and that is what this closes. Once the row
 * that instance claimed has closed (or been released) the tick ends it, on a rule read from `sessions.json`'s
 * `spare` mark.
 *
 * AND LEAVING ONE IS NOT A TIDINESS PROBLEM. A workspace with no agent reports `agent_status: "unknown"`,
 * which `WAKEABLE` excludes and `spawnableRole` refuses -- so an abandoned pane carrying a role's label
 * makes that role permanently unwakeable and unspawnable.
 *
 * NEVER THROWS: it is called from the failure path, and a teardown that can fail the way its caller just
 * did would replace a reported refusal with an unreported one.
 *
 * @param run the herdr call
 * @param workspace the workspace to close
 * @param options the session the workspace is in
 * @param options.session the herdr session, the org's by default
 * @returns a clause to append to the refusal being reported
 */
export function closedNote(run: HerdrRun, workspace: string, { session = ORG_SESSION }: SessionOption = {}): string {
  try {
    run(["--session", session, "workspace", "close", workspace]);
    return closedClause(workspace);
  } catch (error) {
    return notClosedClause(workspace, error);
  }
}

/**
 * {@link closedNote} over an async runner. NEVER REJECTS, for the same reason.
 *
 * @param run the herdr call, over an async runner
 * @param workspace the workspace to close
 * @param options the session the workspace is in
 * @param options.session the herdr session, the org's by default
 */
export async function closedNoteAsync(run: HerdrRunAsync, workspace: string, { session = ORG_SESSION }: SessionOption = {}): Promise<string> {
  try {
    await run(["--session", session, "workspace", "close", workspace]);
    return closedClause(workspace);
  } catch (error) {
    return notClosedClause(workspace, error);
  }
}

/**
 * The clause that says the workspace was closed.
 *
 * @param workspace the workspace that was closed
 */
const closedClause = (workspace: string) => ` -- the workspace it opened (${workspace}) was closed`;

/**
 * The clause that says the workspace could not be closed, and what to do about it.
 *
 * @param workspace the workspace that was not closed
 * @param error the thrown failure from closing it
 */
const notClosedClause = (workspace: string, error: unknown) => ` -- AND the workspace it opened (${workspace}) could NOT be closed (${herdrReason(error)}): close `
  + "it by hand, or that role reads `unknown` to every tick and is never woken again";
