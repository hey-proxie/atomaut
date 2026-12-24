/**
 * EXIT CODES ARE THE CONTRACT. `auto-arm.yml`'s `arm` step goes red on any non-zero, so each code's job is to tell the
 * reader of that red step what state the PR is actually in:
 * - `0` DONE: armed, or deliberately not armed (held, or already merged or closed).
 * - `1` REFUSED: a pipeline-owner login authored a pull request into its review-only lane and nothing was armed (#3254);
 *   or a retired or unknown `session:*` label stopped the labelling (#1000). The arm line printed before it
 *   says whether auto-merge was enabled. Node also exits 1 on an UNCAUGHT throw, which is why a failure after the arm
 *   must never escape as one: it would read as this refusal.
 * - `2` CANNOT_ASK: `--pr`/`--repo` were missing, or the PR could not be read. Nothing was written.
 * - `3` ARMED_THEN_LABEL_FAILED: (#1478) the arm step FINISHED -- auto-merge landed, or there was nothing left to arm
 *   -- and the labelling step after it threw. The message names what landed and the labels that were not applied, so a
 *   caller can tell a partial success from a refusal.
 * - `4` JUMP_UNCONFIRMED: (#2391) a `Fixes-trunk:` jump was GRANTED and the queue read back afterwards does not show the
 *   PR at position 1. The PR may well be queued -- the message says where -- but the front seat the marker asked for is
 *   not confirmed, and the mutation's own exit code is never the evidence of it.
 */
export const EXIT = { DONE: 0, REFUSED: 1, CANNOT_ASK: 2, ARMED_THEN_LABEL_FAILED: 3, JUMP_UNCONFIRMED: 4 };
