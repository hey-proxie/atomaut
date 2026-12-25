// @ts-check
/**
 * HEY-392: the board moves a queued ticket whose repository it cannot push to, to the board that owns it. A source of the board's signals, run just before `moved-signals.ts`.
 *
 * IT IS THE MOVE `move_ticket` MAKES (`move-route.ts`), made by the board: no second way to file. It is STRICTER than a person's, because nobody looks before it acts: every repository the run names is one the board cannot push to
 * and one connection owns them, this process read the refusal within the hour, and the run has no pull request, merged step or worktree. A send that got no answer is never repeated (`unconfirmed-moves.ts`).
 */
import { log, messageOf } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { dismiss, remove } from "../pool/pool-actions.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { boardKeyPath } from "../remote-access/board-key.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port.ts";
import { noteOpenPulls } from "./away-moves-found.ts";
import { accessVerdict, type Unpushable, unpushableOf, type VerdictFacts } from "./access-verdict.ts";
import { moveRecordOf } from "./move-record.ts";
import { type MoveRouteDeps, moveByBoard } from "./move-route.ts";
import { type OwningBoardDeps, owningBoardDeps } from "./owning-board.ts";
import { isRefusalFresh } from "./push-access.ts";
import { dropUnconfirmed, unconfirmedMoves } from "./unconfirmed-moves.ts";

/** What the move answers. */
type MoveAnswer = Readonly<{ error?: string; failed?: string; filed?: Readonly<{ key: string; board: string }> }>;

/** What was last said of a move that did not go through, so a refusal that stands is logged once. */
const said = new WeakMap<PoolContext["store"], Map<string, string>>();

/**
 * How the board that owns a repository is found and reached.
 *
 * @param ctx the pool
 */
const owningOf = (ctx: PoolContext): OwningBoardDeps => owningBoardDeps({ port: ctx.settings.port, keyPath: boardKeyPath(ctx.settings.stateDir) });

/**
 * Move each queued run that can be moved, and finish a move an earlier pass began.
 *
 * @param ctx the pool
 * @param owning how the owning board is found and reached, the real one unless a test replaces it
 */
export async function syncAwayMoves(ctx: PoolContext, owning: OwningBoardDeps = owningOf(ctx)): Promise<void> {
  const { entries } = ctx.store.get();
  const queued = new Set(entries.map(({ ticket }) => ticket.key));
  dropUnconfirmed(ctx.settings.stateDir, [...unconfirmedMoves(ctx.settings.stateDir)].filter((key) => !queued.has(key)));
  const deps = depsOf(ctx, owning);
  for (const entry of entries) await moveIfAway(ctx, deps, entry);
}

/**
 * What the move acts on, as the pool has it.
 *
 * @param ctx the pool
 * @param owning how the owning board is reached
 */
function depsOf(ctx: PoolContext, owning: OwningBoardDeps): MoveRouteDeps {
  const holdStart = (key: string): (() => void) => {
    ctx.removing.add(key);
    return () => {
      ctx.removing.delete(key);
      ctx.wake.run();
    };
  };
  return { store: ctx.store, source: ctx.source, now: ctx.now, remove: (key) => remove(ctx, key), dismiss: (key) => dismiss(ctx, key), wake: () => ctx.wake.run(), holdStart, stateDir: ctx.settings.stateDir, owning };
}

/**
 * Move one run when everything says it may be, or finish the move an earlier pass began.
 *
 * @param ctx the pool
 * @param deps what the move acts on
 * @param listed the run as the pass found it
 */
async function moveIfAway(ctx: PoolContext, deps: MoveRouteDeps, listed: Entry): Promise<void> {
  const { key } = listed.ticket;
  const queue = ctx.store.get();
  const entry = queue.entries.find((each) => each.ticket.key === key);
  const held = entry === undefined ? [] : unpushableOf(entry, queue);
  if (entry === undefined || held.length === 0) return;
  const begun = entry.refiled ?? moveRecordOf(deps.stateDir, key);
  const name = begun?.movedTo ?? await nameToMoveFor(ctx, deps, { entry, held });
  if (name !== undefined) await send(ctx, deps, { key, name });
}

/**
 * The repository a run not yet filed elsewhere is moved for, or undefined when it stays.
 *
 * @param ctx the pool
 * @param deps what the move acts on
 * @param run the run and the repositories it cannot push to
 */
async function nameToMoveFor(ctx: PoolContext, deps: MoveRouteDeps, run: Readonly<{ entry: Entry; held: readonly Unpushable[] }>): Promise<string | undefined> {
  const { entry, held } = run;
  const facts: VerdictFacts = { read: deps.owning.read(), unconfirmed: unconfirmedMoves(deps.stateDir), openPulls: () => undefined };
  const verdict = accessVerdict(entry, ctx.store.get(), { held, facts });
  if (!("move" in verdict) || !held.every(({ repo }) => isRefusalFresh(ctx, repo))) return undefined;
  return (await hasNoOpenPull(ctx, entry.ticket.key, held)) ? verdict.move.name : undefined;
}

/**
 * Whether the code host lists no open pull request naming `key`. A host that cannot be asked is not a no: nothing moves on this pass.
 *
 * @param ctx the pool
 * @param key the ticket's key
 * @param held the repositories the run cannot push to
 */
async function hasNoOpenPull(ctx: PoolContext, key: string, held: readonly Unpushable[]): Promise<boolean> {
  const reviewed = reviewedRepositoriesOf(ctx.settings.clones, await warmOrigins(ctx.settings.clones, ctx.deps.originRun));
  const pulls = await ctx.codeHost.pullsNaming?.(key, [...new Set([...reviewed, ...held.map(({ name }) => name)])]);
  if (pulls === undefined || pulls === null) return false;
  const open = pulls.filter(({ state }) => state === "open").map(({ url }) => url);
  noteOpenPulls(ctx.store, key, open);
  return open.length === 0;
}

/**
 * Make the move, and say once why it did not go through.
 *
 * @param ctx the pool
 * @param deps what the move acts on
 * @param move the ticket's key, and the repository it is moved for
 */
async function send(ctx: PoolContext, deps: MoveRouteDeps, move: Readonly<{ key: string; name: string }>): Promise<void> {
  const { key, name } = move;
  const [status, answer] = await moveByBoard(deps, key, name).catch((err): [number, unknown] => [500, { error: messageOf(err) }]);
  report(ctx, move, { status, ...(answer as MoveAnswer) });
}

/**
 * Say that the move went through, or say once why it did not.
 *
 * @param ctx the pool
 * @param move the ticket's key, and the repository it was moved for
 * @param answer what the move answered
 */
function report(ctx: PoolContext, move: Readonly<{ key: string; name: string }>, answer: MoveAnswer & Readonly<{ status: number }>): void {
  const { key, name } = move;
  const { status, error, failed, filed } = answer;
  const why = error ?? failed;
  if (status === 200 && why === undefined) {
    saidBy(ctx).delete(key);
    log(`${key}: this board cannot push to ${name}, so it is filed as ${filed?.key} on ${filed?.board}`);
  } else if (why !== undefined && saidBy(ctx).get(key) !== why) {
    saidBy(ctx).set(key, why);
    log(`${key}: the board could not move it to the owner of ${name}: ${why}`);
  }
}

/**
 * The pool's record of what was last said.
 *
 * @param ctx the pool
 */
function saidBy(ctx: PoolContext): Map<string, string> {
  const record = said.get(ctx.store) ?? new Map<string, string>();
  said.set(ctx.store, record);
  return record;
}
