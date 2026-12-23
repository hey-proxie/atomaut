// @ts-check
import type { PoolContext } from "./pool-context.ts";

/** How long a close may take, in ms: the cut the synchronous call has always had. The wait holds no loop. */
const CLOSE_MS = 30_000;

/** The closes that are out, so a start can wait for them. Each ends by itself and never rejects. */
export type WorkspaceCloses = Set<Promise<void>>;

/**
 * Ask herdr to close `workspace` and go on. Never throws and never rejects: a close herdr refuses is the same loss it was when its note was dropped (a caller that says it gives `refused`), and the tick's own listing still shows the workspace
 * (`readoptCrashed`, `closeLeftover`) for whatever needs it gone.
 * @param ctx the pool context whose herdr call and close set are used
 * @param workspace the name of the workspace to close
 * @param refused called with the error when herdr refuses the close
 */
export function closeWorkspaceLater(ctx: PoolContext, workspace: string, refused?: (err: unknown) => void): void {
  const close: Promise<void> = ctx.herdrCall(["--session", ctx.session.session, "workspace", "close", workspace], CLOSE_MS).then(() => undefined, (err: unknown) => {
    try {
      refused?.(err);
    } catch {
      // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // A caller's way of saying the refusal is never worth a rejection: the close is out beside the pass, and nothing awaits its answer.
    }
  });
  ctx.workspaceCloses.add(close);
  void close.finally(() => ctx.workspaceCloses.delete(close));
}

/**
 * Whether a close is out. A caller that waits only when one is adds no turn to a pass when none is, so a pass that nothing waits on ends when it did.
 * @param ctx the pool context whose closes are counted
 */
export const closesOut = (ctx: PoolContext): boolean => ctx.workspaceCloses.size > 0;

/**
 * Resolves once every close that was out when it was called has ended. A pass's fill and every start wait for the closes that are out, so a run queued again at once never opens a workspace beside the one it replaces, and the listing `settleSessions` reads never shows a workspace that is closing.
 * @param ctx the pool context whose closes it waits for
 */
export const closesSettled = async (ctx: PoolContext): Promise<void> => {
  await Promise.all([...ctx.workspaceCloses]);
};

/**
 * {@link closesSettled}, or after `limitMs`: an instance that ends waits for the closes it asked, a little, and no longer.
 * @param ctx the pool context whose closes it waits for
 * @param limitMs the longest wait, in ms
 */
export const closesSettledWithin = (ctx: PoolContext, limitMs: number): Promise<void> =>
  Promise.race([closesSettled(ctx), new Promise<void>((resolve) => { setTimeout(resolve, limitMs).unref(); })]);
