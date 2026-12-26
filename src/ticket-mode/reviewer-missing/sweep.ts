// @ts-check
/**
 * The reviewer-missing source of the board's signals (HEY-66). On 2026-12-13 a board with its reviewer on started none for 100 minutes and said nothing. While the pool has no reviewer although its settings start one, this writes one
 * `reviewer-missing` signal, and logs the same sentence on its first sweep and once an hour. A gate that refused is looked at again once an hour, and once it loads the sentence says that only a restart is left.
 */
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { log } from "../pool/pool-state.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { lookAtGate } from "./gate-look.ts";
import type { MissingReviewer } from "./missing.ts";
import type { LookAtGate } from "./missing.types.ts";

const KIND = "reviewer-missing";

/**
 * Write the `reviewer-missing` signal of `context`'s board, or clear it when the board has its reviewer or starts none.
 * @param context the pool
 * @param look loads the gate afresh
 */
export async function syncReviewerMissing(context: Pick<PoolContext, "reviewerMissing" | "settings" | "now">, look: LookAtGate = lookAtGate): Promise<void> {
  const { reviewerMissing: missing, settings: { stateDir } } = context;
  const listed = loadSignals(stateDir).find(({ kind }) => kind === KIND);
  if (missing !== null) await keepListed(context, missing, look);
  else if (listed !== undefined) setSignals(stateDir, "reviewer-missing", []);
}

/** Looks with `look` at, logs and lists `missing` on the board of `context`, keeping the time it was first listed. */
async function keepListed(context: Pick<PoolContext, "settings" | "now">, missing: MissingReviewer, look: LookAtGate): Promise<void> {
  const { stateDir } = context.settings;
  await lookAgain(missing, context.now(), look);
  sayDue(missing, context.now());
  const listed = loadSignals(stateDir).find(({ kind }) => kind === KIND);
  setSignals(stateDir, "reviewer-missing", [signalOf(missing, listed?.since ?? context.now())]);
}

/** The signal that says `missing`, listed since `since`. */
const signalOf = (missing: MissingReviewer, since: number): BoardSignal => ({ kind: KIND, key: null, reason: missing.sentence, since, act: "restart the board; `atomaut doctor` names anything to fix first" });

/** When the gate of `missing` is due a look at `now`, takes it with `look`; a look that failed keeps what was known. */
async function lookAgain(missing: MissingReviewer, now: number, look: LookAtGate): Promise<void> {
  if (!missing.takeLook(now)) return;
  const found = await look();
  if ("failure" in found) log(errorLine(`the reviewer's gate could not be looked at again: ${found.failure}`, { code: "reviewer-gate-unread" }));
  else missing.found(found);
}

/** Logs the sentence of `missing` when it is due at `now`. */
function sayDue(missing: MissingReviewer, now: number): void {
  if (missing.takeSaying(now)) log(errorLine(missing.sentence, { code: "reviewer-missing" }));
}
