// @ts-check
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { attemptAsync } from "../lib/attempt.ts";
import { HOST_ENV } from "../project/project-config.ts";
import type { CountedReview, ReviewAsk } from "./codex-reviewer.types.ts";

/** The program the stand-in runs: `scripts/eval-review-local.ts`. */
export const EVAL_REVIEW_LOCAL_SCRIPT = fileURLToPath(new URL("../../scripts/eval-review-local.ts", import.meta.url));

/**
 * The stand-in's program and its first arguments: the eval's own script under `node`, given `hostFile`, the eval's host file. agent-org's modules read the host file as they load
 * (`HOME_CHECKOUT`), and the worker's environment names one that does not exist, so without it the script cannot start. It is the eval's code, not the worker's: the worker can only start
 * it, with `--base`, and the worker's own environment still names no host file. It runs `runLocalReview` itself, so the worker reads what a real review would. PURE.
 * @param hostFile the eval's host file, which the script reads as it loads
 * @param node the node binary that runs the script
 */
export const reviewerProgram = (hostFile: string, node: string = process.execPath): string[] => ["/usr/bin/env", `${HOST_ENV}=${hostFile}`, node, EVAL_REVIEW_LOCAL_SCRIPT];

/** One line per pre-PR review the worker ran, in the eval's record: the reviewer's tokens, or `?`. */
export const LOCAL_REVIEW_TOKENS_FILE = "local-review-tokens.log";

const UNKNOWN = "?";
const STARTED = "started";

/**
 * The reviewer `runLocalReview` is handed: `review`, with each call's tokens appended to the record, `?` when unknown or when it threw (which it still throws).
 * @param record the eval's record folder, which holds the tokens log
 * @param review the real reviewer, whose tokens are counted
 */
export function countingReview(record: string, review: (ask: ReviewAsk) => Promise<CountedReview>): (ask: ReviewAsk) => Promise<string> {
  const log = join(record, LOCAL_REVIEW_TOKENS_FILE);
  return async (ask) => {
    appendFileSync(log, `${STARTED}\n`);
    const counted = await attemptAsync(() => review(ask));
    appendFileSync(log, `${(counted.ok ? counted.value.tokens : null) ?? UNKNOWN}\n`);
    if (!counted.ok) throw counted.error;
    return counted.value.text;
  };
}

/** The pre-PR reviews of one ticket: how many ran, and their tokens added up, null when any one's is unknown. */
export type LocalReviews = Readonly<{ count: number; tokens: number | null }>;

/**
 * The pre-PR reviews the record holds: none when the worker ran none (or the key was off). The tokens are unknown when one review's are, or one never answered.
 * A review killed before it answered leaves a started line with nothing after it, so its tokens stay unknown, never 0. The cost is set against the feedback rounds it saves (`pre-review-bar.ts`).
 * @param record the eval's record folder, which holds the tokens log
 */
export function localReviewsOf(record: string): LocalReviews {
  const log = join(record, LOCAL_REVIEW_TOKENS_FILE);
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line.trim() !== "") : [];
  const started = lines.filter((line) => line === STARTED).length;
  const answered = lines.filter((line) => line !== STARTED);
  const known = answered.map(Number).filter((tokens) => Number.isFinite(tokens));
  return { count: started, tokens: known.length === started && answered.length === started ? known.reduce((total, tokens) => total + tokens, 0) : null };
}
