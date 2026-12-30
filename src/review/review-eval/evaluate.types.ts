import type { ReviewerWordsRequest } from "./prompt.types.ts";
import type { Label } from "./reply-verdict.types.ts";
import type { PullRequest, Row } from "./review-inputs.types.ts";
import type { EvalPr } from "./sets.types.ts";

/** What one pull request's evaluation came to: the verdict it got, whether it agreed with the label, the note, and the reply. */
export type Result = { pr: EvalPr; got: Label | null; agreed: boolean; note: string; reply: string | null; };

/** The request the reviewer is handed: the tree it works in, the prompt, and the model and effort it runs at. */
export type ReviewRequest = { cwd: string; prompt: string; model: string; effort: string; };

/** The reads and the reviewer an evaluation is given: the seams that keep the harness offline. */
export type EvalDependencies = {
  readPullRequest: (repository: string, number: number) => PullRequest;
  readRow: (repository: string, number: number) => Row;
  readDiff: (repository: string, base: string, head: string) => string;
  /** Put the tree of `sha` in the (empty, existing) `directory`. */
  checkout: (repository: string, sha: string, directory: string) => void;
  /** Ask the reviewer, working in `cwd`, and return its last message. */
  review: (options: ReviewRequest) => Promise<string>;
  /** The reviewer plugin's words for a set that measures them. The script supplies them, so `src/` imports no plugin at run time. */
  reviewerWords?: (request: ReviewerWordsRequest) => string;
};

/** The scratch folder of one evaluation, and the checkout's tree inside it. */
export type ScratchPlace = { dir: string; tree: string; };

/** The options of one evaluation: its scratch parent, the reviewer's model and effort, and the skill to install. */
export type EvaluateOptions = { workDir: string; model: string; effort: string; skillSource?: string; };
