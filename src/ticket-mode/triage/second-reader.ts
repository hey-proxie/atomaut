// @ts-check
/**
 * The second look of a triage run (HEY-675): a model of another family, `codex` in its read-only sandbox, reads a verdict that would close a serious note.
 */
import { REVIEWER_MODEL } from "../../review/review-eval/reviewer.ts";
import { codexReviewCounted } from "../../run-eval/codex-reviewer.ts";
import type { ReaderReply } from "./triage.types.ts";

/**
 * Ask the second reader `prompt` in `folder`.
 * @param prompt what it is asked
 * @param folder the run's folder
 */
export async function secondRead(prompt: string, folder: string): Promise<ReaderReply> {
  return codexReviewCounted({ cwd: folder, prompt, model: REVIEWER_MODEL, effort: "high" });
}
