/** What a caller seeds for the code host conformance checks: the pull requests, repositories and accounts the checks ask about, and what each optional operation needs. */

import type { ChangeRef, WrapperInputs } from "../../contracts/code-host.ts";
import type { StackMergeRequest } from "../../contracts/code-host/merge-queue.types.ts";
import type { HostRepository } from "../../contracts/code-host/repository-picking.types.ts";

/**
 * What the caller has seeded: an open pull request, its repository, one the host has none of, the account the host acts as, and optionally a change for the port's reads, the inputs a wrapper is asked about
 * (a host that installs no wrapper is not asked) and a merged pull request that has findings (`merged`, A11-167).
 */
export type CodeHostProbe = Readonly<{
  pull: string; repository: string; missing: string; self: string; change?: ChangeRef; wrapper?: WrapperInputs; merged?: string;
  /** A failing check's address whose log the host holds (`log`), and the text that log has to contain. */
  check?: Readonly<{ detailsUrl: string; log: string }>;
  /** A head a claim may be written on: the repository, the head, and the environment the claim is written with. Writing one is not undone, so a caller seeds a head it can discard. */
  claim?: Readonly<{ repository: string; head: string; environment: Readonly<Record<string, string>> }>;
  /**
   * The stack merge (contract 1.16). `stackRefusal` is a pull request the host holds in a stack, with the refusal of its stack merge the arm bot left on it at `head`, whose text contains `reason`. `stackRequestRefused` is a request the host cannot make
   * (a repository it holds no arm bot for). A host without `stackMergeFactsOf` or `requestStackMerge` is not asked.
   */
  stackRefusal?: Readonly<{ pull: string; head: string; reason: string }>;
  stackRequestRefused?: StackMergeRequest;
  /** A workflow run the host holds, by its repository (`owner/name`) and id (contract 1.17). A host without `readCiRun` is not asked. */
  ciRun?: Readonly<{ repository: string; runId: number }>;
  /** A branch the host holds workflow runs on, by its repository (`owner/name`) and name, with at least one run that has a job (contract 1.22). A host without `readBranchCi` is not asked. */
  branchCi?: Readonly<{ repository: string; branch: string }>;
  /** A pull request the host holds whose body names `key`, with its repository and state (contract 1.18). A host without `pullsNaming` is not asked. */
  named?: Readonly<{ key: string; repository: string; url: string; state: "open" | "merged" | "closed" }>;
  /** A pull request the host holds that was closed without merging, whose head holds at least one commit that is not on its base and a file that commit changes (contract 1.20). A host without `readClosedWork` is not asked. */
  closed?: string;
  /** The merge group a removal of the probe's pull request was from (`groupCommit`) and the name of the job that failed in its `merge_group` run, which the host holds (contract 1.21). A host without `readQueueFailure` is not asked. */
  queueFailure?: Readonly<{ groupCommit: string; job: string }>;
  /** A pull request the dependency bot opened (`url`) and one in the same repository that someone else opened with a bot-like title (`foreign`), which must not be listed (contract 1.19). A host without `openDependencyPulls` is not asked. */
  dependency?: Readonly<{ repository: string; url: string; foreign: string }>;
  /** Remote URLs of one repository the host holds, in the forms a checkout's `origin` takes, and the repository each names (contract 1.14). A host without a `repositories` group is not asked. */
  remote?: Readonly<{ urls: readonly string[]; repository: HostRepository }>;
  /** A text file the host holds, by its repository (`owner/name`) and path, read at the default branch (contract 4.5). A host without `readRepoPath` is not asked. */
  repoFile?: Readonly<{ repository: string; path: string }>;
  /** A directory the host holds, by its repository and path (empty for the root), with at least one entry, read at the default branch (contract 4.5). A host without `readRepoPath` is not asked. */
  repoDirectory?: Readonly<{ repository: string; path: string }>;
}>;
