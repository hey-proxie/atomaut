// @ts-check
/**
 * The cancelled run that blocks an approved, armed pull request no ticket holds (A11-618): the board reruns it, as it does for a ticket's pull request (`../pool-checks/pool-cancelled-gate.ts`, A11-342, A11-403).
 *
 * a11ign/a11ign#5771 was a Dependabot bump approved at its head, armed, and BLOCKED behind three cancelled runs of `gate` (the group of `ci.yml`'s meta runs cancels the runs of a pull request's first labels). A ticket's pull request has them rerun, and
 * a pull request no ticket holds has no run to do it, so it sat BLOCKED and out of the merge queue. THE CASE, THE QUIET-HEAD TEST AND THE BOUNDS ARE THE TICKET PATH'S, NOT A SECOND RULE: {@link cancelledGateRuns}, {@link isHeadBusy} and
 * {@link cancelledStep}. Only where the tries are kept differs (`rerun-tries.ts`).
 */
import { pullLabel } from "../board-view/pull-label.ts";
import { cancelledRerunWords } from "../board-view/pull-requests/cancelled-rerun-words.ts";
import type { CancelledRerun } from "../board-view/pull-requests/cancelled-rerun-words.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { cancelledGateRuns, checksOf, isHeadBusy } from "../pool-checks/pool-cancelled-gate.ts";
import { cancelledStep } from "../pr-state-machine/cancelled-run-transitions.ts";
import type { CancelledTries } from "../pr-state-machine/cancelled-run-transitions.types.ts";
import type { Case, OpenPull, RerunRuns } from "./cancelled-gate.types.ts";
import type { GateAnswer, GateStop, PullTries, RerunTries } from "./index.types.ts";
import { entryAt, NO_TRIES } from "./rerun-tries.ts";
/**
 * What the board does about the cancelled runs that block `pull`, given the `kept` tries: it reruns the first one, on a head where no run of the workflow is in progress, and logs it, on the board `context`. At most `MAX_CANCELLED_RERUNS` reruns
 * are taken at a head and the third cancelled run is the stop, which is logged once and listed; a refusal is logged and asked again up to `MAX_REFUSALS`. A pull request that is not the case, a head the board cannot read (its tries are kept), and a host that
 * cannot rerun a whole run (`rerunRuns` absent) are left alone.
 */
export async function answerCancelledGate(context: PoolContext, pull: OpenPull, kept: RerunTries): Promise<GateAnswer> {
  const { url, read } = pull;
  const { head } = read;
  if (head === null) return { tries: kept[url], stop: undefined };
  const before = entryAt(kept, url, head);
  const runs = cancelledGateRuns(read);
  const { rerunRuns } = context.codeHost;
  if (rerunRuns === undefined || runs.length === 0) return { tries: before, stop: undefined };
  const tries = await nextStep(context, { url, read, head, runs, rerunRuns: rerunRuns.bind(context.codeHost) }, before);
  return { tries, stop: tries?.stopped === true ? stopOf(pull, tries) : undefined };
}

/** The tries after the board's next step at the head of `target` on the board `context`: the step {@link cancelledStep} decides from the tries `before` and whether the head is quiet. */
async function nextStep(context: PoolContext, target: Case, before: PullTries | undefined): Promise<PullTries | undefined> {
  const tries: CancelledTries = before ?? NO_TRIES;
  if (cancelledStep(tries, "unread").do === "leave") return before;
  const step = cancelledStep(tries, await isHeadBusy(context, target.runs, target.head));
  if (step.do === "stop") return stopped(target, tries, context.now());
  if (step.do === "rerun") return rerun(target, tries);
  return before;
}

/** Says the board stopped rerunning the cancelled runs of `target`, in its log, and keeps the `tries` with when it did (`at`). */
function stopped(target: Case, tries: CancelledTries, at: number): PullTries {
  const { url, read, head } = target;
  say({ url, head, checks: checksOf(read), stopped: true });
  return { ...tries, head, stopped: true, stoppedAt: at };
}

/** Reruns the first of the cancelled runs of `target`, whole (two reruns of one workflow cancel each other), and keeps in the `tries` whether the host took it. */
async function rerun(target: Case, tries: CancelledTries): Promise<PullTries> {
  const { url, read, head, runs, rerunRuns } = target;
  const refusal = await refusalOf(rerunRuns, runs[0]);
  say({ url, head, checks: checksOf(read), ...(refusal !== null && { refused: refusal }) });
  return refusal === null ? { ...tries, head, taken: tries.taken + 1 } : { ...tries, head, refused: tries.refused + 1 };
}

/** Why the code host would not rerun `run` through `rerunRuns`, in its first line, or null when it took it. A host that throws is read as one that refused. */
async function refusalOf(rerunRuns: RerunRuns, run: string): Promise<string | null> {
  try {
    const refused = await rerunRuns([run]);
    return refused === null ? null : firstLine(refused);
  } catch (error) {
    return firstLine(messageOf(error));
  }
}

/** The first line of `text`, or "no reason given" when it has none. PURE. */
const firstLine = (text: string): string => text.trim().split("\n", 1)[0] || "no reason given";

/** Logs what the board did, in the board's own log, in the words `rerun` gives and the ticket path uses. */
function say(rerun: CancelledRerun): void {
  log(`ticketless: ${cancelledRerunWords(rerun)}`);
}

/** The stop to list for the pull request `pull` once its `tries` say when the board stopped: the board's words without the pull request's label, which the signal's lead gives. PURE. */
function stopOf(pull: OpenPull, tries: PullTries): GateStop | undefined {
  const { url, read } = pull;
  if (tries.stoppedAt === undefined || read.head === null) return undefined;
  const words = cancelledRerunWords({ url, head: read.head, checks: checksOf(read), stopped: true });
  return { at: tries.stoppedAt, words: words.slice(pullLabel(url).length + 1) };
}
