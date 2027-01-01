/** The code host contract: {@link CodeHost}, what a code host plugin implements. */

import type { CodeHostPort } from "../../ticket-port/port.types.ts";
import type { AllowanceAccount, AllowanceReading } from "./allowances.types.ts";
import type { GithubCallCounts } from "./call-counts.types.ts";
import type { CodeHostCi } from "./code-host/ci.types.ts";
import type { CodeHostMergeQueue } from "./code-host/merge-queue.types.ts";
import type { CodeHostPullReads } from "./code-host/pull-reads.types.ts";
import type { CodeHostPullWrites } from "./code-host/pull-writes.types.ts";
import type { CodeHostRepositoryAccess } from "./code-host/repository-access.types.ts";
import type { CodeHostRepositories } from "./code-host/repository-picking.types.ts";
import type { CodeHostReviews } from "./code-host/review.types.ts";
import type { CodeHostDrafts } from "./code-host-drafts.types.ts";
import type { CodeHostReleases } from "./code-host-releases.types.ts";
import type { CodeHostRows } from "./code-host-rows.types.ts";
import type { CodeHostWrapper } from "./code-host-wrapper.types.ts";

/**
 * A code host plugin. Every read answers `null` for "could not ask", never for "there is none": a caller that acts on `null` acts on a guess.
 * Its members are declared by topic in the ports it extends, one file each in `code-host/`.
 */
export interface CodeHost extends CodeHostPort, CodeHostReleases, CodeHostDrafts, CodeHostRepositoryAccess, CodeHostPullReads, CodeHostPullWrites, CodeHostMergeQueue, CodeHostCi, CodeHostReviews {
  /**
   * How many calls the host has made to the place pull requests live since it started (contract 2.1): `/api/health` serves this. A host without it is read as one that counts none.
   */
  readCallCounts?(): GithubCallCounts;
  /**
   * What is left of each hourly allowance of each of `accounts` (contract 5.20, optional, HEY-692), read off a real call for each, so it costs one call of each allowance. An allowance that cannot be read answers `left: null`, never 0. A host without it
   * is read as one with no allowance to report.
   */
  readAllowances?(accounts: readonly AllowanceAccount[]): Promise<readonly AllowanceReading[]>;
  /** The routing wrapper of an org host (contract 1.3), or absent for a code host that installs none. */
  readonly wrapper?: CodeHostWrapper;
  /** Row mode's GitHub operations (contract 1.7), or absent for a code host that serves ticket mode only. */
  readonly rows?: CodeHostRows;
  /** The accounts, organisations and repositories a person can pick at onboard, and the clone of one (contract 1.14), or absent for a code host that lists none. */
  readonly repositories?: CodeHostRepositories;
}
