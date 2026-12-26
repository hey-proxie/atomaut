// @ts-check
/**
 * HEY-392: the board moves a queued ticket whose repository it cannot push to, to the board that owns it. A source of the board's signals, run just before `moved-signals.ts`.
 *
 * IT IS THE MOVE `move_ticket` MAKES (`move-route.ts`), made by the board: no second way to file. It is STRICTER than a person's, because nobody looks before it acts: every repository the run names is one the board cannot push to
 * and one connection owns them, this process read the refusal within the hour, and the run has no pull request, merged step or worktree. A send that got no answer is never repeated (`unconfirmed-moves.ts`).
 */
import { log, messageOf } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { dismiss, holdStart, remove } from "../pool/pool-actions.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { boardKeyPath } from "../remote-access/board-key.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port.ts";
import { noteOpenPulls } from "./away-moves-found.ts";
import { accessVerdict, unpushableOf } from "./access-verdict.ts";
import type { Unpushable, VerdictFacts } from "./access-verdict.types.ts";
import type { AwayRun, MoveAnswer, MoveTarget, ReportedAnswer } from "./away-moves.types.ts";
import { moveRecordOf } from "./move-record.ts";
import { moveByBoard } from "./move-route.ts";
import type { MoveRouteDependencies } from "./move-route.types.ts";
import { owningBoardDependencies } from "./owning-board.ts";
import type { OwningBoardDependencies } from "./owning-board.types.ts";
import { isRefusalFresh } from "./push-access.ts";
import { dropUnconfirmed, unconfirmedMoves } from "./unconfirmed-moves.ts";

/** What was last said of a move that did not go through, so a refusal that stands is logged once. */
const said = new WeakMap<PoolContext["store"], Map<string, string>>();

/**
 * How the board that owns a repository is found and reached.
 *
 * @param context the pool
 */
const owningOf = (context: PoolContext): OwningBoardDependencies => owningBoardDependencies({ port: context.settings.port, keyPath: boardKeyPath(context.settings.stateDir) });

/**
 * Move each queued run that can be moved, and finish a move an earlier pass began.
 *
 * @param context the pool
 * @param owning how the owning board is found and reached, the real one unless a test replaces it
 */
export async function syncAwayMoves(context: PoolContext, owning: OwningBoardDependencies = owningOf(context)): Promise<void> {
  const { entries } = context.store.get();
  const queued = new Set(entries.map(({ ticket }) => ticket.key));
  dropUnconfirmed(context.settings.stateDir, [...unconfirmedMoves(context.settings.stateDir)].filter((key) => !queued.has(key)));
  const dependencies = dependenciesOf(context, owning);
  for (const entry of entries) await moveIfAway(context, dependencies, entry);
}

/**
 * What the move acts on, as the pool has it.
 *
 * @param context the pool
 * @param owning how the owning board is reached
 */
function dependenciesOf(context: PoolContext, owning: OwningBoardDependencies): MoveRouteDependencies {
  return { store: context.store, source: context.source, now: context.now, remove: (key) => remove(context, key), dismiss: (key) => dismiss(context, key), wake: () => context.wake.run(), holdStart: (key) => holdStart(context, key), stateDir: context.settings.stateDir, owning };
}

/**
 * Move one run when everything says it may be, or finish the move the board began.
 *
 * @param context the pool
 * @param dependencies what the move acts on
 * @param listed the run as the pass found it
 */
async function moveIfAway(context: PoolContext, dependencies: MoveRouteDependencies, listed: Entry): Promise<void> {
  const { key } = listed.ticket;
  const found = awayRunOf(context, dependencies, key);
  if (found === undefined) return;
  if ("begunFor" in found) return send(context, dependencies, { key, name: found.begunFor });
  if (!(await hasNoOpenPull(context, key, found.held))) return;
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- why it is judged twice
  // The queue may have changed while the host answered: the run can be gone, released or have a worktree by now.
  const still = awayRunOf(context, dependencies, key);
  if (still !== undefined && "name" in still) await send(context, dependencies, { key, name: still.name });
}

/**
 * What the run of `key` calls for now: finishing a move already filed, or a new one for `name`, subject to what the code host lists for the repositories `held`; undefined when it stays.
 *
 * @param context the pool
 * @param dependencies what the move acts on
 * @param key the ticket's key
 */
function awayRunOf(context: PoolContext, dependencies: MoveRouteDependencies, key: string): AwayRun | undefined {
  const queue = context.store.get();
  const entry = queue.entries.find((each) => each.ticket.key === key);
  const held = entry === undefined ? [] : unpushableOf(entry, queue);
  if (entry === undefined || held.length === 0) return undefined;
  const begun = entry.refiled ?? moveRecordOf(dependencies.stateDir, key);
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- why a person's is left
  // A person's half-done move may name a state of its own, which finishing it here would override.
  if (begun !== undefined) return begun.byBoard === true ? { begunFor: begun.movedTo } : undefined;
  const facts: VerdictFacts = { read: dependencies.owning.read(), unconfirmed: unconfirmedMoves(dependencies.stateDir), openPulls: () => undefined };
  const verdict = accessVerdict(entry, queue, { held, facts });
  return "move" in verdict && held.every(({ repo }) => isRefusalFresh(context, repo)) ? { name: verdict.move.name, held } : undefined;
}

/**
 * Whether the code host lists no open pull request naming `key`. A host that cannot be asked is not a no: nothing moves on this pass.
 *
 * @param context the pool
 * @param key the ticket's key
 * @param held the repositories the run cannot push to
 */
async function hasNoOpenPull(context: PoolContext, key: string, held: readonly Unpushable[]): Promise<boolean> {
  const reviewed = reviewedRepositoriesOf(context.settings.clones, await warmOrigins(context.settings.clones, context.deps.originRun));
  const pulls = await context.codeHost.pullsNaming?.(key, [...new Set([...reviewed, ...held.map(({ name }) => name)])]);
  if (pulls === undefined || pulls === null) return false;
  const open = pulls.filter(({ state }) => state === "open").map(({ url }) => url);
  noteOpenPulls(context.store, key, open);
  return open.length === 0;
}

/**
 * Make the move, and say once why it did not go through.
 *
 * @param context the pool
 * @param dependencies what the move acts on
 * @param move the ticket's key, and the repository it is moved for
 */
async function send(context: PoolContext, dependencies: MoveRouteDependencies, move: MoveTarget): Promise<void> {
  const { key, name } = move;
  const [status, answer] = await movedOutcome(dependencies, key, name);
  report(context, move, { status, ...(answer as MoveAnswer) });
}

/**
 * What the board answered to the move, or the failure it threw as a 500.
 *
 * @param dependencies what the move acts on
 * @param key the ticket's key
 * @param name the repository the move is for
 */
async function movedOutcome(dependencies: MoveRouteDependencies, key: string, name: string): Promise<[number, unknown]> {
  try {
    return await moveByBoard(dependencies, key, name);
  } catch (error) {
    return [500, { error: messageOf(error) }];
  }
}

/**
 * Say that the move went through, or say once why it did not.
 *
 * @param context the pool
 * @param move the ticket's key, and the repository it was moved for
 * @param answer what the move answered
 */
function report(context: PoolContext, move: MoveTarget, answer: ReportedAnswer): void {
  const { key, name } = move;
  const { status, error, failed, filed } = answer;
  const why = error ?? failed;
  if (status === 200 && why === undefined) {
    saidBy(context).delete(key);
    log(`${key}: this board cannot push to ${name}, so it is filed as ${filed?.key} on ${filed?.board}`);
  } else if (why !== undefined && saidBy(context).get(key) !== why) {
    saidBy(context).set(key, why);
    log(`${key}: the board could not move it to the owner of ${name}: ${why}`);
  }
}

/**
 * The pool's record of what was last said.
 *
 * @param context the pool
 */
function saidBy(context: PoolContext): Map<string, string> {
  const record = said.get(context.store) ?? new Map<string, string>();
  said.set(context.store, record);
  return record;
}
