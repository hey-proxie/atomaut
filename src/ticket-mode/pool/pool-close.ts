// @ts-check
import type { PoolContext } from "./pool-context.types.ts";
import type { CloseRefused } from "./pool-close.types.ts";

/** How long a close may take, in ms: the cut the synchronous call has always had. The wait holds no loop. */
const CLOSE_MS = 30_000;


/**
 * Ask herdr to close `workspace` and go on. Never throws and never rejects: a close herdr refuses is the same loss it was when its note was dropped (a caller that says it gives `refused`), and the tick's own listing still shows the workspace
 * (`readoptCrashed`, `closeLeftover`) for whatever needs it gone.
 * @param context the pool context whose herdr call and close set are used
 * @param workspace the name of the workspace to close
 * @param refused called with the error when herdr refuses the close
 */
export function closeWorkspaceLater(context: PoolContext, workspace: string, refused?: CloseRefused): void {
  const close: Promise<void> = requestClose(context, workspace, refused);
  context.workspaceCloses.add(close);
  void close.finally(() => context.workspaceCloses.delete(close));
}

/**
 * Asks herdr for the close, and says a refusal to the caller. Resolves once herdr has answered, and never rejects.
 * @param context the pool context whose herdr call makes the close
 * @param workspace the name of the workspace to close
 * @param refused called with the error when herdr refuses the close
 */
async function requestClose(context: PoolContext, workspace: string, refused: CloseRefused | undefined): Promise<void> {
  try {
    await context.herdrCall(["--session", context.session.session, "workspace", "close", workspace], CLOSE_MS);
  } catch (error) {
    sayRefusal(refused, error);
  }
}

/**
 * Gives herdr's refusal to the caller. A caller's own failure is never worth a rejection: the close is out beside the pass, and nothing awaits its answer.
 * @param refused the caller's way of hearing the refusal, if it gave one
 * @param error the error herdr refused the close with
 */
function sayRefusal(refused: CloseRefused | undefined, error: unknown): void {
  try {
    refused?.(error);
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // A caller's way of saying the refusal is never worth a rejection: the close is out beside the pass, and nothing awaits its answer.
  }
}

/**
 * Whether a close is out. A caller that waits only when one is adds no turn to a pass when none is, so a pass that nothing waits on ends when it did.
 * @param context the pool context whose closes are counted
 */
export const hasClosesOut = (context: PoolContext): boolean => context.workspaceCloses.size > 0;

/**
 * Resolves once every close that was out when it was called has ended. A pass's fill and every start wait for the closes that are out, so a run queued again at once never opens a workspace beside the one it replaces, and the listing `settleSessions` reads never shows a workspace that is closing.
 * @param context the pool context whose closes it waits for
 */
export const closesSettled = async (context: PoolContext): Promise<void> => {
  await Promise.all(context.workspaceCloses);
};

/**
 * {@link closesSettled}, or after `limitMs`: an instance that ends waits for the closes it asked, a little, and no longer.
 * @param context the pool context whose closes it waits for
 * @param limitMs the longest wait, in ms
 */
export const closesSettledWithin = (context: PoolContext, limitMs: number): Promise<void> =>
  Promise.race([closesSettled(context), new Promise<void>((resolve) => { setTimeout(resolve, limitMs).unref(); })]);
