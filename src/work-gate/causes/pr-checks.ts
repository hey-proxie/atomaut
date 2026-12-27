import { rows } from "../../plugins/rows.ts";
import type { GhRun } from "../index.types.ts";
import type { RequiredContexts } from "../pr-checks.types.ts";

/**
 * THE ONE READER OF "WHICH CHECKS CAN BLOCK A MERGE ON `main`", shared by this gate's `requiredCheckNames` and `queue-table.ts`'s `requiredContexts`. It is the code host's: rulesets first, classic branch
 * protection only when they give nothing (`plugins/github/rows/pulls/gate-pull-reads.ts`). Neither -> `null`, which is still UNKNOWN and still fails open at every caller -- never `[]`, which would read as "nothing blocks".
 *
 * `repository` is `owner/name`, or gh's own `{owner}/{repo}` placeholder (the gate's default). Never throws: a refusal, or a code host that cannot be asked, becomes part of `diagnosis`.
 * @param run runs `gh` with the given arguments and returns its output
 * @param repository the repository as `owner/name`, or gh's `{owner}/{repo}` placeholder
 */
export function readRequiredContexts(run: GhRun, repository = "{owner}/{repo}"): RequiredContexts {
  try {
    return rows().readRequiredContexts({ run, repo: repository });
  } catch (error) {
    return { contexts: null, diagnosis: `the code host could not be asked (${String((error as Error)?.message ?? error).split("\n", 1)[0]}).` };
  }
}
