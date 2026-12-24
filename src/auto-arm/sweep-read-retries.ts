/**
 * The bounded, waited re-reads the auto-arm sweep makes of the API before it believes an arm, a merge or a failed read, the blocking sleep those re-reads use, and the lines a re-read settles with.
 */
import { attempt } from "../lib/attempt.ts";

/**
 * The bounded, waited re-read itself, shared by `mergedMeanwhile` and `confirmArmed`: the same race, asked of a different field. It believes the first `true`. A throw is logged with its cause and counts as `false` for that attempt, never short-circuiting the loop, because not knowing why a read failed is not the same as knowing the thing it was asking about is false.
 * @param given the read and its bounds
 * @param given.number the pull request's number
 * @param given.repo the repository the pull request is in
 * @param given.label names the read in the log
 * @param given.reads how many times to read
 * @param given.waitMs how long to wait between reads, in milliseconds
 * @param given.waitFor turns that wait into the one used, in milliseconds
 * @param given.read reads the answer from the API
 * @param given.sleep blocks between two reads
 * @param given.log writes a line for each read that failed
 * @returns whether any read said `true`
 */
export function retryRead({ number, repo, label, reads, waitMs, waitFor, read, sleep, log }: {
        number: string; repo: string; label: string; reads: number; waitMs: number;
        waitFor: (realMs: number) => number;
        read: (number: string, repo: string) => boolean; sleep: (ms: number) => void;
        log: (line: string) => void;
    }): boolean {
  for (let round = 1; round <= reads; round += 1) {
    if (readSaysTrue({ number, repo, label, round, reads, read, log })) return true;
    if (round < reads) sleep(waitFor(waitMs));
  }
  return false;
}

function readSaysTrue({ number, repo, label, round, reads, read, log }: {
        number: string; repo: string; label: string; round: number; reads: number;
        read: (number: string, repo: string) => boolean; log: (line: string) => void;
    }): boolean {
  const answer = attempt(() => read(number, repo));
  if (!answer.ok) {
    log(`SWEEP: #${number} ${label} read ${round}/${reads} FAILED -- `
      + `${answer.error instanceof Error ? answer.error.message : answer.error}`);
  }
  return answer.ok && answer.value;
}

/**
 * Blocks for `ms`. `main()` is synchronous end to end, like every `gh` call it makes.
 * @param ms how long to block, in milliseconds
 */
export function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms);
}

export function mergedMeanwhileLine(number: string): string {
  return `SWEEP: #${number} SKIPPED -- merged meanwhile, between this run's `
    + "candidate read and its arm. Nothing to arm and nothing wrong.";
}

export function armedMeanwhileLine(number: string): string {
  return `SWEEP: #${number} SKIPPED -- armed meanwhile: the API reports it `
    + "auto-merging or in the merge queue, between this run's candidate read and its arm. The arm this "
    + "run attempted was already unnecessary, and `gh`'s non-zero exit is that, not a failure.";
}
