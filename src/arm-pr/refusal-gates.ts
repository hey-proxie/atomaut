import { ejectionVerdict } from "../pulls/pr-armed-state.ts";
import { crossRepoRedVerdict } from "../pulls/cross-repo-red.ts";
import { deliberateRefusalVerdict } from "../decisions/deliberate-refusal.ts";
import { trimmedRunOrOwn } from "../plugins/rows.ts";
import type { Run } from "./code-host-reads.types.ts";
import { EXIT } from "./exit-codes.ts";
import { blockerVerdict } from "./blocker-verdict.ts";
import { announceBlocked } from "./announce.ts";
import { disarmRedLeg } from "./disarm.ts";

/**
 * The refusals after authorship and before any write: a PR that the ejection, blocker, cross-repo-red or deliberate-refusal gate holds is not armed.
 * @param args the pull request, its repo, author, body and runner, and the seams the refusals are said through
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.author the PR's author, or null or undefined when it could not be read
 * @param args.prBody the PR's body, or null
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 * @param args.log the seam a line is said through
 * @param args.error the seam a refused line is said through
 * @param args.deliberate the deliberate-refusal verdict reader, or absent for the real one
 * @returns the exit code the refusal ends the run with, or `null` when every gate is clear and the run goes on to arm.
 */
export function refusalGatesBeforeArm({ number, repo, author, prBody, run, log, error, deliberate: deliberateVerdict = deliberateRefusalVerdict }: {
  number: string; repo: string; author: string | null | undefined; prBody: string | null; run?: Run; log: (line: string) => void; error: (line: string) => void; deliberate?: typeof deliberateRefusalVerdict;
}): number | null {
  const runner = trimmedRunOrOwn(run);
  const ejectionRefusal = ejectionGate({ number, repo, run, log, error });
  if (ejectionRefusal !== null) return ejectionRefusal;
  const blockerRefusal = blockerGate({ number, repo, prBody, run, log, error });
  if (blockerRefusal !== null) return blockerRefusal;
  const crossRedRefusal = crossRedGate({ number, repo, prBody, run, runner, log, error });
  if (crossRedRefusal !== null) return crossRedRefusal;
  return deliberateGate({ number, repo, author, runner, log, error, deliberateVerdict });
}

/**
 * #3487: the ejection gate, one of the refusals after authorship and before any write. A refusal is a DONE, as a hold is: the PR is waiting for a push, not failing.
 * The armed predicate is the code host's rule, asked in one place and imported here rather than re-decided.
 * @param args the PR's number and repo, the run, and the seams the refusal is said through
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.run the run seam, or undefined
 * @param args.log the seam a line is said through
 * @param args.error the seam a refused line is said through
 * @returns the exit code the refusal ends the run with, or `null` when the gate is clear
 */
function ejectionGate({ number, repo, run, log, error }: { number: string; repo: string; run?: Run; log: (line: string) => void; error: (line: string) => void; }): number | null {
  const ejection = ejectionVerdict({ number, repo, run });
  if (ejection.kind === "clear") return null;
  const cannotAsk = ejection.kind === "cannot-ask";
  (cannotAsk ? error : log)(`arm-pr: NOT arming #${number} -- ${ejection.why}`);
  return cannotAsk ? EXIT.CANNOT_ASK : EXIT.DONE;
}

/**
 * #3544: the blocker gate, one of the refusals after authorship and before any write. A block is a DONE, as a hold is: the PR waits on a row, it is not failing.
 * @param args the PR's number, repo and body, the run, and the seams the refusal is said through
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.prBody the PR's body, or null
 * @param args.run the run seam, or undefined
 * @param args.log the seam a line is said through
 * @param args.error the seam a refused line is said through
 * @returns the exit code the refusal ends the run with, or `null` when the gate is clear
 */
function blockerGate({ number, repo, prBody, run, log, error }: { number: string; repo: string; prBody: string | null; run?: Run; log: (line: string) => void; error: (line: string) => void; }): number | null {
  const blocker = blockerVerdict({ repo, prBody, run });
  if (blocker.kind === "clear") return null;
  const cannotAsk = blocker.kind === "cannot-ask";
  (cannotAsk ? error : log)(`arm-pr: NOT arming #${number} -- ${blocker.why}`);
  if (blocker.kind === "open-blocker") announceBlocked({ number, repo, verdict: blocker, run, error });
  return cannotAsk ? EXIT.CANNOT_ASK : EXIT.DONE;
}

/**
 * agent-org#992: the cross-repo-red gate, one of the refusals after authorship and before any write, the same shape. A red leg the declaration has not answered is a DONE, as a block is.
 * The verdict is asked once for both arming doors, and the sweep imports it from here.
 * @param args the PR's number, repo and body, the raw run and the trimmed runner, and the seams the refusal is said through
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.prBody the PR's body, or null
 * @param args.run the raw run seam, or undefined
 * @param args.runner the trimmed runner
 * @param args.log the seam a line is said through
 * @param args.error the seam a refused line is said through
 * @returns the exit code the refusal ends the run with, or `null` when the gate is clear
 */
function crossRedGate({ number, repo, prBody, run, runner, log, error }: { number: string; repo: string; prBody: string | null; run?: Run; runner: Run; log: (line: string) => void; error: (line: string) => void; }): number | null {
  const crossRed = crossRepoRedVerdict({ number, repo, prBody, run: runner });
  if (crossRed.kind === "clear") return null;
  const cannotAsk = crossRed.kind === "cannot-ask";
  (cannotAsk ? error : log)(`arm-pr: NOT arming #${number} -- ${crossRed.why}`);
  if (crossRed.kind !== "cross-repo-red") return cannotAsk ? EXIT.CANNOT_ASK : EXIT.DONE;
  const stuck = disarmAndAnnounce({ number, repo, run, log, error, crossRed });
  if (stuck !== null) return stuck;
  return cannotAsk ? EXIT.CANNOT_ASK : EXIT.DONE;
}

/**
 * agent-org#1278: a `cross-repo-red` refusal DISARMS the pull request it refuses, then says so: the disarm runs BEFORE the comment, because the comment's first line is its outcome.
 * @param args the PR's number and repo, the raw run, the seams the disarm and the comment are said through, and the red-leg verdict
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.run the raw run seam, or undefined
 * @param args.log the seam a line is said through
 * @param args.error the seam a refused line is said through
 * @param args.crossRed the red-leg verdict
 * @param args.crossRed.kind the verdict's kind
 * @param args.crossRed.why why the legs are red
 * @param args.crossRed.files the files the red legs change
 * @returns `EXIT.CANNOT_ASK` when the PR is still armed or queued after the disarm, else `null` and the gate falls through
 */
function disarmAndAnnounce({ number, repo, run, log, error, crossRed }: { number: string; repo: string; run?: Run; log: (line: string) => void; error: (line: string) => void; crossRed: { kind: "cross-repo-red"; why: string; files: string[]; }; }): number | null {
  const disarm = disarmRedLeg({ number, repo, run });
  (disarm.disarmed ? log : error)(`arm-pr: ${disarm.disarmed ? "disarmed" : "NOT disarmed"} #${number} -- ${disarm.outcome}`);
  announceBlocked({ number, repo, verdict: crossRed, run, error,
    lead: `**Disarmed: ${disarm.disarmed ? "yes" : "no"} (${disarm.outcome}).**` });
  return disarm.stuck ? EXIT.CANNOT_ASK : null;
}

/**
 * agent-org#1501: the deliberate-refusal gate, one of the refusals after authorship and before any write, the same shape. What a11ign's `deliberateRefusals` job refused is a DONE, as a hold is: the PR
 * waits for a push or an edit. `cannot-ask` is a refusal to arm and exits CANNOT_ASK, never "fine".
 * The verdict is imported and never re-decided, so the sweep asks the same function and the job can leave `gate`'s `needs`.
 * @param args the PR's number, repo and author, the trimmed runner, the seams the refusal is said through, and the deliberate-refusal verdict reader
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.author the PR's author, or null or undefined when it could not be read
 * @param args.runner the trimmed runner
 * @param args.log the seam a line is said through
 * @param args.error the seam a refused line is said through
 * @param args.deliberateVerdict the deliberate-refusal verdict reader
 * @returns the exit code the refusal ends the run with, or `null` when the gate is clear
 */
function deliberateGate({ number, repo, author, runner, log, error, deliberateVerdict }: { number: string; repo: string; author: string | null | undefined; runner: Run; log: (line: string) => void; error: (line: string) => void; deliberateVerdict: typeof deliberateRefusalVerdict; }): number | null {
  const deliberate = deliberateVerdict({ number, repo, author, run: runner });
  if (deliberate.kind === "clear") return null;
  const cannotAsk = deliberate.kind === "cannot-ask";
  (cannotAsk ? error : log)(`arm-pr: NOT arming #${number} -- ${deliberate.why}`);
  if (!cannotAsk) announceBlocked({ number, repo, verdict: { why: deliberate.why, deliberate: true }, run: runner, error });
  return cannotAsk ? EXIT.CANNOT_ASK : EXIT.DONE;
}
