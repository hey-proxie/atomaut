/** The conformance checks of the optional operations a code host may leave out (contracts 1.4 to 5.15), each run only when the host has its operation. */

import type { Subject } from "../rows-support.types.ts";
import type { Conditional } from "../suite.types.ts";
import { CHECK_AND_CLAIM_CHECKS } from "./optional-operation-checks/check-and-claim-checks.ts";
import { CI_CHECKS } from "./optional-operation-checks/ci-checks.ts";
import { ENDED_PULL_CHECKS } from "./optional-operation-checks/ended-pull-checks.ts";
import { MERGE_CHECKS } from "./optional-operation-checks/merge-checks.ts";
import { NAMING_CHECKS } from "./optional-operation-checks/naming-checks.ts";
import { PULL_RECORD_CHECKS } from "./optional-operation-checks/pull-record-checks.ts";
import { PULL_WRITE_CHECKS } from "./optional-operation-checks/pull-write-checks.ts";
import { QUEUE_CHECKS } from "./optional-operation-checks/queue-checks.ts";
import { REPOSITORIES_CHECKS } from "./optional-operation-checks/repositories-checks.ts";
import { REPOSITORY_LIST_CHECKS } from "./optional-operation-checks/repository-list-checks.ts";
import { REPOSITORY_PATH_CHECKS } from "./optional-operation-checks/repository-path-checks.ts";
import { STACK_CHECKS } from "./optional-operation-checks/stack-checks.ts";
import { WRAPPER_CHECKS } from "./optional-operation-checks/wrapper-checks.ts";

/** In the order the suite runs them. */
export const OPTIONAL_OPERATION_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  ...CHECK_AND_CLAIM_CHECKS,
  ...ENDED_PULL_CHECKS,
  ...QUEUE_CHECKS,
  ...PULL_WRITE_CHECKS,
  ...STACK_CHECKS,
  ...PULL_RECORD_CHECKS,
  ...REPOSITORY_PATH_CHECKS,
  ...REPOSITORY_LIST_CHECKS,
  ...CI_CHECKS,
  ...NAMING_CHECKS,
  ...REPOSITORIES_CHECKS,
  ...MERGE_CHECKS,
  ...WRAPPER_CHECKS,
};
