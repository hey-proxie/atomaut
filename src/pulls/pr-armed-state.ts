/**
 * Must load under a bare `actions/checkout`: both arming doors run there, and the code host is loaded by `require` from the checkout's own `plugins/github` (`src/plugins/code-host-slot.ts`), which needs no install and no build.
 */
import { delegate, delegates } from "../plugins/rows.ts";
import { boardAccounts } from "../board/board-accounts.ts";
import { personHoldOf, personHoldWords } from "../holds/person-hold.ts";
import type { QueueEjection } from "../plugins/contracts/code-host-rows.ts";

/**
 * The rule for whether a pull request is armed lives in `plugins/github/rows/pulls/armed-state.ts`, behind the code host's `rows`, because it is GitHub's language. These names are kept so `arm-pr.ts`, `auto-arm-sweep.ts`, `approved-unqueued.ts` and `queue-table.ts` ask one definition; `auto-arm-sweep.ts` re-exports `armedFromApi` because `work-gate.ts` reads it from there.
 */
export const { armedQueryArgs, armedFromApi, armedReason, ejectionQueryArgs, queueEjectionOf } = delegates("armedQueryArgs", "armedFromApi", "armedReason", "ejectionQueryArgs", "queueEjectionOf");

const readQueueEjection = delegate("readQueueEjection");

type Ask = { number: string | number; repo: string; run?: (ghArgs: string[]) => string };
type Refusal = { kind: "ejected" | "held" | "cannot-ask"; why: string };

/**
 * THE ONE PLACE THE ARMING PATHS ASK "WAS THIS PR EJECTED, AND IS ITS HEAD UNMOVED?" -- `arm-pr` and the `auto-arm-sweep` both call it, so neither can queue what the other refuses. The code host's
 * `readQueueEjection` decides, this only asks it.
 *
 * `cannot-ask` IS A REFUSAL TO ARM, NOT A CLEAR: a refused read is `null`, and `null` is never "not ejected" -- the direction `armabilityOf` already takes for an unreadable label list. Both callers already have
 * a "could not ask" outcome, and it is that one.
 *
 * A PULL REQUEST A PERSON HOLDS IS NOT ARMED EITHER: the same read carries what that is decided from, so no arming path can ask one and not the other.
 *
 * `ask` names the pull request. Its `run` is the caller's own executor while the caller has not moved (the sweep's, the gate's), or absent: the code host runs it.
 * @param ask the pull request, with the caller's own `run` when it has one
 */
export function ejectionVerdict(ask: Ask): { kind: "clear" } | Refusal {
  const read = readEjectionOr(ask);
  if ("kind" in read) return read;
  const held = heldVerdict(ask.number, read.ejection);
  if (held.kind !== "clear") return held;
  if (!read.ejection.ejected) return { kind: "clear" };
  const { removedAt } = read.ejection;
  return { kind: "ejected", why: `the merge queue EJECTED it for failed checks${removedAt ? ` at ${removedAt}` : ""} `
    + "and nothing has been pushed to its head since. Arming it again without a push re-enters the queue and fails the "
    + "same way (and makes the entries behind it rebuild); the remedy is a push to the head" };
}

/**
 * Whether a person holds the pull request `ask` names, for a write that readies it without arming it. `cannot-ask` is a refusal, as for {@link ejectionVerdict}.
 * @param ask the pull request, with the caller's own `run` when it has one
 */
export function personHoldVerdict(ask: Ask): { kind: "clear" } | Refusal {
  const read = readEjectionOr(ask);
  return "kind" in read ? read : heldVerdict(ask.number, read.ejection);
}

/**
 * The merge queue's history of pull request `number` of `repo`, read through `run`, or the refusal for a read that failed.
 * @param ask the pull request
 * @param ask.number the pull request's number
 * @param ask.repo the repository it belongs to
 * @param ask.run the caller's own executor for the read, or none
 */
function readEjectionOr({ number, repo, run }: Ask): { ejection: QueueEjection } | Refusal {
  const read = readQueueEjectionOrRefusal({ number, repo, run });
  if (read === null) return { kind: "cannot-ask", why: `the API did not return #${number}'s merge-queue history` };
  return "kind" in read ? read : { ejection: read };
}

function readQueueEjectionOrRefusal({ number, repo, run }: Ask): QueueEjection | null | Refusal {
  try {
    return readQueueEjection({ number, repo, run });
  } catch (cause) {
    return { kind: "cannot-ask", why: `could not read #${number}'s merge-queue history: ${(cause as Error).message}` };
  }
}

function heldVerdict(number: string | number, { holdEvents }: QueueEjection): { kind: "clear" } | Refusal {
  const hold = holdEvents === undefined ? null : personHoldOf({ ...holdEvents, own: boardAccounts() });
  return hold === null ? { kind: "clear" }
    : { kind: "held", why: `#${number} is ${personHoldWords(hold)}; it stays until a person marks it ready or a new commit is reviewed` };
}
