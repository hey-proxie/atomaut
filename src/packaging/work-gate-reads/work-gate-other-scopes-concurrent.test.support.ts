/** Test support: what `work-gate-other-scopes-concurrent.test.ts` and `work-gate-other-scopes-concurrent.e2e.test.ts` share. */
import { SHADOW_STATE_DIR_ENV } from "../../host/host-config.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { trunkRunsKey } from "../../plugins/fakes/pulls/code-host-queue.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { trunkOfCodeRepository } from "../../trunk/trunk-red.ts";
import { scopesOf } from "../../work-gate/vocabulary.ts";

/**
 * The state directory is this file's own, because `readTrunkRed` remembers a missing workflow for a day: a host's markers would change the call count this file checks.
 */
export const STATE = temporaryDirectoryForFile("other-scopes-state-");
export const SHADOW_BEFORE = process.env[SHADOW_STATE_DIR_ENV];

export const OTHERS = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
export const OTHER_CODE = OTHERS.filter((scope) => scope.code !== null);

/**
 * Gives each other code repository's workflow no run yet on the fake code host the reads are served by. A repository whose workflow the world does not hold answers 404 and is then never asked again, so each one is given a workflow with no run yet.
 * @param host the fake code host, changed in place
 */
export function giveOtherWorkflowsNoRuns(host: ReturnType<typeof createFakeCodeHost>): void {
  for (const { key, code } of OTHER_CODE) {
    const source = trunkOfCodeRepository(key, present(code, "the code repository of the other workflows").repo);
    for (const filter of noRunFiltersOf(source)) host.rowsWorld.tail.queue.trunkRuns.set(trunkRunsKey(present(code, "the code repository of the other workflows").repo, source.workflow, filter), []);
  }
}

/**
 * The filters of a repository's trunk-run reads, or one unfiltered read when it has none.
 * @param source the repository's trunk source
 */
const noRunFiltersOf = (source: ReturnType<typeof trunkOfCodeRepository>) => (source.eventFilters.length === 0 ? [null] : source.eventFilters);
