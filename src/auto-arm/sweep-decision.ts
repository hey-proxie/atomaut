/**
 * The arm decision the auto-arm sweep makes for one open pull request: the pure rule over its labels and check runs, and the API refusals asked before it arms.
 */
import { armabilityOf, HOLD_PREFIX } from "../pulls/pr-hold-state.ts";
import { authorshipVerdict } from "../ownership/lane-ownership.ts";
import { PARITY } from "../review/review-attribution.ts";
import { SESSION_PREFIX, BLOCKED_LABEL } from "../project/project-vocabulary.ts";
import { ejectionVerdict } from "../pulls/pr-armed-state.ts";
import { announceBlocked, blockerVerdict } from "../pulls/arm-pr.ts";
import { runOrOwn } from "../plugins/rows.ts";
import { crossRepoRedVerdict } from "../pulls/cross-repo-red.ts";
import { deliberateRefusalVerdict } from "../decisions/deliberate-refusal.ts";

/**
 * The decision for one pull request, with a warning printed for each hold lookalike first. The warnings never change the answer: this returns `sweepDecision`'s own result, so a lookalike on a green, unheld pull request still arms.
 * @param pr the pull request's number, labels and check-run count
 * @param pr.number the number, as a string or a number
 * @param pr.labels the label names
 * @param pr.checkRunCount how many check runs its head has
 * @param io the seams: where the warnings go
 * @param io.log writes one warning line
 * @returns the arm decision and the reason it gives
 */
export function decideAndWarn({ number, labels, checkRunCount }: { number: string | number; labels: string[]; checkRunCount: number; }, { log = console.log }: { log?: (line: string) => void; } = {}): { arm: boolean; reason: string; } {
  for (const label of holdLookalikes(labels)) {
    const why = label.startsWith(SESSION_PREFIX)
      ? `a \`${SESSION_PREFIX}\` label is OWNERSHIP, not a hold, since 2026-09-09`
      : "no code reads it";
    log(`SWEEP: #${number} carries \`${label}\`, which looks like a hold but is not one (${why}) -- a hold is `
      + `\`pnpm run pr:hold ${number} --session=<name>\` (\`${HOLD_PREFIX}<name>\`)`);
  }
  return sweepDecision({ labels, checkRunCount });
}

/**
 * Labels that look like a hold and are not one. A hand-added `pr:hold` once armed a PR its author believed was held: `pr:hold` is the name of the command that writes a hold, not a hold, so the sweep warns about it. `session:` is on the list because it was the hold label and is ownership now. Warning only: the one hold spelling is `HOLD_PREFIX`, and a second spelling that also refused would state the fact twice.
 * @param labels the pull request's label names
 * @returns the lookalikes, in the PR's own label order
 */
export function holdLookalikes(labels: string[]): string[] {
  return labels.filter((label) => !label.startsWith(HOLD_PREFIX)
    && (["pr:hold", "hold", "held"].includes(label.toLowerCase()) || label.startsWith(SESSION_PREFIX)));
}

/**
 * May an unattended sweep arm this pull request? The whole decision, as one pure function.
 * A person's refusal is the `blocked` label on the pull request, never a number written in a workflow, since a number outlives its reason silently. A pull request with no check runs at all is refused, since a required context that never ran reads as clean and nothing has tested its code. A hold is decided only in `pr-hold-state.ts`, which both callers read, since a second copy let a held pull request be re-armed by its next event. Everything else is armed, because GitHub cannot complete a merge this arms without `gate`, and so `mergeSafety` reports green for the real, current head.
 * Only a parity violation refuses among the parity answers: `correct`, absent and `unobservable` all arm, because `unobservable` was every review's answer before attribution was recorded.
 * @param given the pull request's facts the decision reads
 * @param given.labels the label names
 * @param given.checkRunCount how many check runs its head has
 * @param given.holdReason the reason a hold was read, when one was
 * @param given.parity the parity verdict for the review that would arm it
 * @param given.parityOwner the session that owns the parity, for the refusal to name
 * @param given.reviewedBy the sessions that reviewed it, for the refusal to name
 * @returns whether to arm, and the reason
 */
export function sweepDecision({ labels, checkRunCount, holdReason = null, parity, parityOwner, reviewedBy = [] }: {
        labels: string[]; checkRunCount: number; holdReason?: string | null; parity?: string;
        parityOwner?: string; reviewedBy?: string[];
    }): { arm: boolean; reason: string; } {
  if (labels.includes(BLOCKED_LABEL)) return blockedVerdict();
  const held = armabilityOf({ labels, holdReason });
  if (!held.arm) return held;
  if (parity === PARITY.violation) return { arm: false, reason: parityViolationReason({ parityOwner, reviewedBy }) };
  if (checkRunCount === 0) return strandedVerdict();
  return { arm: true, reason: `${checkRunCount} check run(s) on its head` };
}

function blockedVerdict(): { arm: boolean; reason: string; } {
  return { arm: false, reason: `labelled \`${BLOCKED_LABEL}\` -- a person refused this one, and a green \`gate\` does not answer that` };
}

function strandedVerdict(): { arm: boolean; reason: string; } {
  return {
    arm: false,
    reason: "NO CHECK RUNS EXIST for its head -- not one, ever. Nothing has tested this code; push to the "
      + "branch to trigger `ci.yml`. This is STRANDED, not slow",
  };
}

/**
 * Why an off-parity review does not arm, saying by whom and who should have. A bare "refused" costs the author the re-prompt this refusal exists to make possible. Names are optional so a caller that knows only the verdict still gets a reason that says what rule was broken.
 * @param given the names the reason gives
 * @param given.parityOwner the session that owns the parity, when known
 * @param given.reviewedBy the sessions that reviewed it
 */
function parityViolationReason({ parityOwner, reviewedBy }: { parityOwner?: string; reviewedBy: string[]; }) {
  const by = reviewedBy.length > 0 ? reviewedBy.map((s) => `\`${s}\``).join(", ") : "a session other than its parity owner";
  const owner = parityOwner ? `\`${parityOwner}\`` : "its parity owner";
  return `reviewed off parity -- by ${by}, and the parity rule gives this PR to ${owner}. Arming now would queue it before `
    + `${owner}'s verdict can stop it (#2079); prompt ${owner} for a verdict at this head`;
}

export function skipIfHeld({ number, repo, arm, reason, refusal, failed }: { number: string; repo: string; arm: boolean; reason: string; refusal: ReturnType<typeof refusalBeforeArming>; failed: string[]; }): boolean {
  if (refusal.kind !== "clear") {
    reportRefusal({ number, repo, refusal, failed });
    return true;
  }
  if (!arm) {
    console.log(`SWEEP: #${number} SKIPPED -- ${reason}`);
    return true;
  }
  return false;
}

export function reportRefusal({ number, repo, refusal, failed }: { number: string; repo: string; refusal: Exclude<ReturnType<typeof refusalBeforeArming>, { kind: "clear"; }>; failed: string[]; }): void {
  console.log(`SWEEP: #${number} SKIPPED -- ${refusal.why}`);
  if (refusal.kind === "open-blocker" || refusal.kind === "cross-repo-red") announceBlocked({ number, repo, verdict: refusal, error: console.error });
  else if (refusal.kind === "deliberate") announceBlocked({ number, repo, verdict: { why: refusal.why, deliberate: true }, error: console.error });
  if (refusal.kind === "cannot-ask") failed.push(number);
}

/**
 * The asks the sweep makes of the API after `sweepDecision` said yes, as one verdict. Authorship comes first, then the queue history: an ejected pull request with an unmoved head is not armed, because `arm-pr` refuses it and the sweep would arm on the same event what `arm-pr` just refused. Then a row the pull request closes with an open `blocked-by` edge. Then a lab pull request whose cross-repo leg fails on a file the newest trunk run passed, with no `Cross-repo-red: <row>` line. The deliberate refusal is asked last, because it is the dearest ask. `prBody` is the pull request's body as read; a body that was not read is `cannot-ask`.
 * @param given the pull request's facts and the reader to ask with
 * @param given.number the pull request's number
 * @param given.repo the repository, as `owner/name`
 * @param given.author the pull request's author
 * @param given.prBody the body as read, or `null` when it was not read
 * @param given.run runs `gh` with the arguments and returns its stdout
 * @returns the refusal, or `clear` when nothing holds the pull request
 */
export function refusalBeforeArming({ number, repo, author, prBody, run }: { number: string; repo: string; author: string; prBody: string | null; run?: (ghArgs: string[]) => string; }): { kind: "clear"; } | { kind: "refused" | "ejected" | "held" | "cannot-ask"; why: string; } | { kind: "open-blocker"; why: string; blockers: number[]; } | { kind: "cross-repo-red"; why: string; files: string[]; } | { kind: "deliberate"; why: string; } {
  const runner = runOrOwn(run);
  const authorship = authorshipVerdict({ number, repo, author, run: runner });
  if (authorship.kind !== "clear") return authorship;
  return refusalAfterAuthorship({ number, repo, author, prBody, run, runner });
}

function refusalAfterAuthorship({ number, repo, author, prBody, run, runner }: { number: string; repo: string; author: string; prBody: string | null; run: ((ghArgs: string[]) => string) | undefined; runner: (ghArgs: string[]) => string; }): ReturnType<typeof refusalBeforeArming> {
  const ejection = ejectionVerdict({ number, repo, run });
  if (ejection.kind !== "clear") return ejection;
  const blocker = blockerVerdict({ repo, prBody, run });
  if (blocker.kind !== "clear") return blocker;
  const crossRed = crossRepoRedVerdict({ number, repo, prBody, run: runner });
  if (crossRed.kind !== "clear") return crossRed;
  const deliberate = deliberateRefusalVerdict({ number, repo, author, run: runner });
  return deliberate.kind === "refused" ? { kind: "deliberate", why: deliberate.why } : deliberate;
}
