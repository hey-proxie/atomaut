/** The host's own code host for `improve publish` (HEY-642): the reads and the one write `pr:open` makes. */
import { defaultGh } from "../../../pr-open/create-send-and-labels.ts";
import { defaultBranchPulls } from "../../../pr-open/git-and-row-reads.ts";
import { remoteSlugOf } from "../../../pr-open/region-and-claim-checks/checkout-repository.ts";
import { git } from "../../../ticket-eval/run/task-tree.ts";
import type { CodeHost } from "./publish.types.ts";

export const hostCodeHost: CodeHost = {
  repositoryOf: (checkout) => remoteSlugOf((words) => git(words, checkout)),
  pullsOf: defaultBranchPulls,
  gh: defaultGh,
};
