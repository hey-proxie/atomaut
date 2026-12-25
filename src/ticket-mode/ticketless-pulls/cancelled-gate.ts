// @ts-check
/**
 * The cancelled run that blocks an approved, armed pull request no ticket holds (A11-618): the board reruns it, as it does for a ticket's pull request (`../pool-checks/pool-cancelled-gate.ts`, A11-342, A11-403).
 *
 * a11ign/a11ign#5771 was a Dependabot bump approved at its head, armed, and BLOCKED behind three cancelled runs of `gate` (the group of `ci.yml`'s meta runs cancels the runs of a pull request's first labels). A ticket's pull request has them rerun, and
 * a pull request no ticket holds has no run to do it, so it sat BLOCKED and out of the merge queue. THE CASE, THE QUIET-HEAD TEST AND THE BOUNDS ARE THE TICKET PATH'S, NOT A SECOND RULE: {@link cancelledGateRuns}, {@link isHeadBusy} and
 * {@link cancelledStep}. Only where the tries are kept differs (`rerun-tries.ts`).
 */
import { messageOf, log } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { checksOf, cancelledGateRuns, isHeadBusy } from "../pool-checks/pool-cancelled-gate.ts";
import { cancelledStep, type CancelledTries } from "../pr-state-machine/pr-state-machine.ts";
import { cancelledRerunWords } from "../board-view/cancelled-rerun-words.ts";
import type { CancelledRerun } from "../board-view/cancelled-rerun-words.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { entryAt, NO_TRIES, type PullTries, type RerunTries } from "./rerun-tries.ts";
import type { GateStop } from "./detect.ts";

/** An open pull request no ticket holds, at `url`, and what the board read of it (`read`). */
type OpenPull = Readonly<{ url: string; read: PullFeedback }>;

/** The tries to keep for the pull request (none when it has none at its head), and the stop to list when the board has stopped rerunning it. */
export type GateAnswer = Readonly<{ tries: PullTries | undefined; stop: GateStop | undefined }>;

/** The code host's whole-run rerun, answering the refusal's text or null when it took the run. */
type RerunRuns = NonNullable<CodeHost["rerunRuns"]>;

/** The case the board answers: the pull request, its `head`, the cancelled `runs` that block it there, and the host's `rerunRuns`, bound to it. */
type Case = OpenPull & Readonly<{ head: string; runs: readonly string[]; rerunRuns: RerunRuns }>;

/**
 * What the board does about the cancelled runs that block `pull`, given the `kept` tries: it reruns the first one, on a head where no run of the workflow is in progress, and logs it, on the board `ctx`. At most `MAX_CANCELLED_RERUNS` reruns
 * are taken at a head and the third cancelled run is the stop, which is logged once and listed; a refusal is logged and asked again up to `MAX_REFUSALS`. A pull request that is not the case, a head the board cannot read (its tries are kept), and a host that
 * cannot rerun a whole run (`rerunRuns` absent) are left alone.
 */
export async function answerCancelledGate(ctx: PoolContext, pull: OpenPull, kept: RerunTries): Promise<GateAnswer> {
  const { url, read } = pull;
  const { head } = read;
  if (head === null) return { tries: kept[url], stop: undefined };
  const before = entryAt(kept, url, head);
  const runs = cancelledGateRuns(read);
  const { rerunRuns } = ctx.codeHost;
  if (runs.length === 0 || rerunRuns === undefined) return { tries: before, stop: undefined };
  const tries = await nextStep(ctx, { url, read, head, runs, rerunRuns: rerunRuns.bind(ctx.codeHost) }, before);
  return { tries, stop: tries?.stopped === true ? stopOf(pull, tries) : undefined };
}

/** The tries after the board's next step at the head of `target` on the board `ctx`: the step {@link cancelledStep} decides from the tries `before` and whether the head is quiet. */
async function nextStep(ctx: PoolContext, target: Case, before: PullTries | undefined): Promise<PullTries | undefined> {
  const tries: CancelledTries = before ?? NO_TRIES;
  if (cancelledStep(tries, "unread").do === "leave") return before;
  const step = cancelledStep(tries, await isHeadBusy(ctx, target.runs, target.head));
  if (step.do === "stop") return stopped(target, tries, ctx.now());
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
  say({ url, head, checks: checksOf(read), ...(refusal === null ? {} : { refused: refusal }) });
  return refusal === null ? { ...tries, head, taken: tries.taken + 1 } : { ...tries, head, refused: tries.refused + 1 };
}

/** Why the code host would not rerun `run` through `rerunRuns`, in its first line, or null when it took it. A host that throws is read as one that refused. */
async function refusalOf(rerunRuns: RerunRuns, run: string): Promise<string | null> {
  try {
    const refused = await rerunRuns([run]);
    return refused === null ? null : firstLine(refused);
  } catch (err) {
    return firstLine(messageOf(err));
  }
}

/** The first line of `text`, or "no reason given" when it has none. PURE. */
const firstLine = (text: string): string => text.trim().split("\n")[0] || "no reason given";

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
