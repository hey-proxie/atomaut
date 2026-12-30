/**
 * Creates the labels a claim or a release is about to add, together where it can.
 */

import { assertNoLeakInArgv } from "../../../lib/leak-patterns.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import type { runBatch } from "../../../work-gate/reads/read-memo-and-exit/first-wave-batch.ts";
import { claimGh,CODE_HOST_COMMAND } from "../../claim-runners-and-vocabulary.ts";
import type { LabelEnsure } from "./label-creation.types.ts";

/**
 * Creates each label before it is added, because `gh issue edit --add-label` refuses a label that does not exist, and the failure is not atomic: the same command's `--remove-label` still applies. `--force` makes creation idempotent, so a label a previous claim made does not fail.
 * Exported, not module-private, because `row-file.ts` needs the identical creation for the `lane:<owner>` labels it derives.
 * `repo` is the repository the labels are created in: the tracker's, for a claim in a tracker that is not the first, since that repository holds none of them until a claim makes them.
 * @param labels the label names to create
 * @param deps the creation's options, all optional
 * @param deps.batch asks the creates together; absent, one by one
 * @param deps.repo the repository the labels are created in
 */
export function ensureLabelsExist(labels: string[], { batch, repo: repository = REPO }: LabelEnsure = {}) {
  if (batch !== undefined && labels.length > 1 && isCreatedTogether(labels.map((label) => rows().ensureLabelArgs(label, repository)), batch)) return;
  for (const label of labels) rows().ensureLabelIn({ repo: repository, name: label, run: claimGh });
}

/**
 * The claim's label creates run together. Each create is idempotent and reads nothing of another's, so they can run as one batch.
 * A refused create, or a batch that could not run, is asked again one at a time: `--force` makes the repeat harmless, and the repeat is what throws before any label of the row is written. `false` here means nothing is known to have landed.
 * The batch is a spawn of its own, so the leak guard is asked here as well.
 * @param argvs the argument list of each create
 * @param batch the batch runner
 * @returns whether every create was answered
 */
export function isCreatedTogether(argvs: string[][], batch: typeof runBatch): boolean {
  try {
    return isAnsweredOrNoted(argvs, batch);
  } catch (error) {
    process.stderr.write(`NOTE: the label creates could not be batched, so they run one by one: ${Error.isError(error) ? error.message : String(error)}\n`);
    return false;
  }
}

function isAnsweredOrNoted(argvs: string[][], batch: typeof runBatch): boolean {
  if (isEveryCreateAnswered(argvs, batch)) return true;
  process.stderr.write("NOTE: a label create was refused in the batch, so the creates run one by one\n");
  return false;
}

function isEveryCreateAnswered(argvs: string[][], batch: typeof runBatch): boolean {
  for (const commandArguments of argvs) assertNoLeakInArgv(CODE_HOST_COMMAND, commandArguments);
  const answers = batch(argvs.map((commandArguments) => ({ args: commandArguments, repo: undefined })));
  return answers.every((answer) => !("failed" in answer));
}
