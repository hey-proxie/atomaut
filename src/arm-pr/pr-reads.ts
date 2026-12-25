import { reads } from "./code-host-reads.ts";
import type { Run } from "./code-host-reads.types.ts";

/**
 * Pure: is there anything left to arm on a PR in this state?
 *
 * #1022: A PR THAT HAS ALREADY MERGED IS THE SUCCESS STATE, and `arm-pr` used to go red on it. Marking
 * #1020 ready fired this workflow while `gate` was already green, so GitHub merged the PR immediately and
 * `gh pr merge --auto` answered `GraphQL: Merge already in progress`; every non-zero `gh` exit throws, so
 * the step failed on a PR that had merged correctly seconds earlier.
 *
 * `null` is not a settled state and never reads as one -- an unreadable PR must not resolve to "nothing to
 * do", which is the shape `armDecision` above already refuses for labels.
 * @param {string | null} state
 * @returns {string | null} a reason there is nothing to arm, or `null` to go ahead
 */
/** Is there anything left to arm on a pull request in this state? PURE, and the code host's (#1022): `MERGED` and `CLOSED` are the states with nothing left to arm; `null` is never one. */
export const { settledReason } = reads;

/**
 * The PR's `state` right now, or `null` if it cannot be read -- never a guess, and never a default.
 * @param args the pull request to read
 * @param args.number the pull request's number
 * @param args.repo the repository it lives in
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 */
export function prState({ number, repo, run }: { number: string; repo: string; run?: Run; }): string | null {
  try {
    return reads.pullStateOf({ repo, number, run });
  } catch (cause) {
    console.error(`arm-pr: could not read #${number}'s state: ${(cause as Error).message}`);
    return null;
  }
}

/**
 * #2046: HAS SOMEBODY ELSE ALREADY ARMED THIS PR? -- the question `state` structurally cannot answer.
 *
 * `prState` above asks `gh pr view --json state`, and a pull request sitting at position 1 of the merge
 * queue answers `OPEN` to it forever. That is not a gap in the read, it is a gap in REST: `mergeQueueEntry`
 * is a GraphQL-only object, which is why `pr-armed-state.ts` exists and why this asks it instead.
 *
 * UNREADABLE IS NOT ARMED. A throw here returns `null`, and `null` re-throws the original merge failure --
 * `armDecision`'s "Unreadable is not unheld" pointed at the other predicate. The direction matters: a false
 * `null` costs one red check on a PR that merges anyway, and a false "armed" hides a PR nobody is merging.
 *
 * @returns which armed state it is in, or `null` for neither-armed-nor-readable
 * @param args the pull request to read
 * @param args.number the pull request's number
 * @param args.repo the repository it lives in
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 * @param args.error the seam a read failure is said through
 */
export function armedAlready({ number, repo, run, error = console.error }: { number: string; repo: string; run?: Run; error?: (line: string) => void; }): string | null {
  try {
    return reads.armedReasonOf({ repo, number, run });
  } catch (cause) {
    error(`arm-pr: could not read whether #${number} is already armed: `
      + `${(cause as Error).message}`);
    return null;
  }
}

/**
 * The PR's labels, body and state in ONE read, or all three null when the read fails -- never a guess.
 *
 * #1969: `failure` CARRIES THE MESSAGE OUT rather than leaving it in the log. The caller has to say
 * whether the refusal is about this PR or about the credential, and it cannot ask a `null` that question.
 * `null` when the read succeeded, so the two states stay as distinct here as `labels` keeps them.
 *
 * `state` comes along on the read that was already happening, so the common case costs no extra `gh` call.
 * @param args the pull request, and the seams the read is made through
 * @param args.number the pull request's number
 * @param args.repo the repository it lives in
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 * @param args.error the seam a read failure is said through
 */
export function readPr({ number, repo, run, error }: { number: string; repo: string; run?: Run; error: (line: string) => void; }): {
    labels: string[] | null; prBody: string | null; state: string | null; author?: string | null;
    failure: string | null;
} {
  try {
    const view = reads.readPullForArming({ repo, number, run });
    return { labels: view.labels, prBody: view.body, state: view.state, author: view.author, failure: null };
  } catch (cause) {
    return unreadPr({ number, failure: (cause as Error).message, error });
  }
}

function unreadPr({ number, failure, error }: { number: string; failure: string; error: (line: string) => void; }): ReturnType<typeof readPr> {
  error(`arm-pr: could not read #${number}'s labels: ${failure}`);
  return { labels: null, prBody: null, state: null, author: null, failure };
}
