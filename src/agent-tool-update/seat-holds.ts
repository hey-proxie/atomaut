/**
 * Which seats a move holds, and how long it waits for the ones let finish: a seat mid-turn that runs a tool to be moved is refused, or waited for when it was named.
 * The seat listing, the clock and the sleep are passed in, so this module does not import the command.
 */
import { SMOKES } from "./host-seams/tool-names.ts";
import type { Tool } from "./index.types.ts";
import type { JudgeSeatsOptions, SeatDependencies, SeatStep, SeatWait } from "./seat-holds.types.ts";

/**
 * A MID-TURN SEAT THAT RUNS A TOOL TO BE MOVED HOLDS THE MOVE (#665): unnamed refuses at once, named is waited for (bounded). A seat outside `toMove`'s products is neither
 * named in the refusal nor waited for. Moving the daemon interrupts a reviewer's turn, and a worker's tool is replaced under it.
 * @param dependencies the seams the seat listing and the clock come from
 * @param toMove the tools the move would change
 * @param wait what the run was told about the seats: its own session, the seats let finish, and the bounds
 * @param wait.session the caller's own session, which is never held on
 * @param wait.letFinish the seats the caller names to let finish
 * @param wait.waitMs how long a named seat may be waited for, in milliseconds
 * @param wait.pollMs how often the seat listing is read while waiting, in milliseconds
 * @returns the refusal's words when the move must not run, or `null` when every seat it would disturb is idle or was let finish.
 */
export function awaitIdleSeats(dependencies: SeatDependencies, toMove: readonly Tool[], wait: SeatWait): string | null {
  const deadline = dependencies.now() + wait.waitMs;
  for (;;) {
    const step = judgeSeats({ dependencies, toMove, wait, deadline });
    if (step.done) return step.refusal;
  }
}


/**
 * One reading of the seat listing for {@link awaitIdleSeats}. When a named seat is still mid-turn, it waits the poll interval before it returns.
 * @param options the seams, the tools to move, the bounds and the deadline
 * @param options.dependencies the seams the seat listing and the clock come from
 * @param options.toMove the tools the move would change
 * @param options.wait the seats and the bounds the run was given
 * @param options.deadline the time after which a named seat is no longer waited for
 */
function judgeSeats({ dependencies, toMove, wait, deadline }: JudgeSeatsOptions): SeatStep {
  const seen = dependencies.working();
  if (seen === null) return { done: true, refusal: "NOT READ: herdr's seat listing, so whether a reviewer or worker is mid-turn is unknown and nothing was moved." };
  const mid = seen.filter((name) => name !== wait.session && toolsHeldBy(name, toMove).length > 0);
  const unnamed = mid.filter((name) => !wait.letFinish.includes(name));
  if (unnamed.length > 0) return { done: true, refusal: refusalUnnamed(unnamed, toMove) };
  if (mid.length === 0) return { done: true, refusal: null };
  if (dependencies.now() >= deadline) return { done: true, refusal: refusalStill(mid, wait.waitMs) };
  dependencies.sleep(wait.pollMs);
  return { done: false };
}

/**
 * The refusal for seats mid-turn that were not named in `--let-finish`.
 * @param unnamed the mid-turn seats that were not named
 * @param toMove the tools the move would change
 */
function refusalUnnamed(unnamed: string[], toMove: readonly Tool[]): string {
  return `REFUSED: ${unnamed.map((name) => heldWord(name, toMove)).join(", ")} ${unnamed.length === 1 ? "is" : "are"} mid-turn and ${unnamed.length === 1 ? "was" : "were"} not named in --let-finish; nothing was moved. `
    + "Name a seat to let it finish first, or run again when it is idle.";
}

/**
 * The refusal for named seats that stayed mid-turn past the bound.
 * @param mid the seats still mid-turn
 * @param waitMs the bound, in milliseconds
 */
function refusalStill(mid: string[], waitMs: number): string {
  return `REFUSED: ${mid.join(", ")} still mid-turn after ${Math.round(waitMs / 60_000)} min of letting ${mid.length === 1 ? "it" : "them"} finish; nothing was moved.`;
}

/**
 * A mid-turn seat's label with the product it runs and the tools it holds the move for.
 * @param name the seat's herdr label
 * @param toMove the tools the move would change
 */
function heldWord(name: string, toMove: readonly Tool[]): string {
  const tools = toolsHeldBy(name, toMove).join(", ");
  const product = productOfSeat(name);
  return product === null ? `${name} (product unknown, so held for ${tools})` : `${name} (runs ${product}, held for ${tools})`;
}

/**
 * WHICH PRODUCT A SEAT RUNS, from its herdr label (agent-org#665). This is the ONE place a label becomes a product, so a third product is one edit here and a line in
 * {@link SMOKES}. A reviewer is Codex; the seats the org runs on Claude Code are the persistent `ceo`, `orchestrator` and `product-manager` and every `worker-…`. Anything else
 * (a scratch `smoke-…` pane, a role added later) is `null`: its product is NOT KNOWN, and {@link toolsHeldBy} holds it for every tool being moved rather than guess it idle.
 * @param label the seat's herdr label
 * @returns the product the seat runs, or `null` when the label names neither rule.
 */
export function productOfSeat(label: string): "codex" | "claude" | null {
  if (label === "reviewer" || label.startsWith("reviewer-")) return "codex";
  if (["ceo", "orchestrator", "product-manager"].includes(label) || label.startsWith("worker-")) return "claude";
  return null;
}

/**
 * @param label the mid-turn seat's herdr label
 * @param toMove the tools this run would move
 * @returns the tools in `toMove` that a mid-turn `label` runs, so the ones this run would disturb under it; every one of them when its product is not known.
 */
export function toolsHeldBy(label: string, toMove: readonly Tool[]): Tool[] {
  const product = productOfSeat(label);
  if (product === null) return [...toMove];
  const run = new Set(SMOKES.filter((s) => s.product === product).flatMap((s) => s.tools));
  return toMove.filter((t) => run.has(t));
}
