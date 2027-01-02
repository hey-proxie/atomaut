/**
 * Every `gh` call made on ticket mode's behalf goes through the one runner here, and every pull request read comes from one snapshot per repository, which every write drops.
 * The reads answer `null` for "could not ask", never for "there is none".
 */
import { fileURLToPath } from "node:url";

import type { ChangeRef } from "../../../src/plugins/contracts/code-host.ts";
import type { CodeHost } from "../../../src/plugins/contracts/code-host.types.ts";
import type { VerdictDoor } from "../../../src/plugins/contracts/code-host/review.types.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import { allowanceReadsOf } from "../allowances/allowances.ts";
import { listenToPull } from "../calls/event-listen.ts";
import type { ListenSpawn } from "../calls/event-listen.types.ts";
import { ghRunner } from "../gh.ts";
import { createRepositories } from "../repository/repositories.ts";
import { repositoryCloneArguments, repositoryViewArguments } from "../repository/repository-arguments.ts";
import { gateRunner, runGhTogether } from "../rows/gate/gate-runner.ts";
import { createRows } from "../rows/index.ts";
import type { RowsRunners } from "../rows/index.types.ts";
import { armedReasonOf, armMergeOf } from "../rows/pulls/arming.ts";
import type { ArmMergeSeams } from "../rows/pulls/arming.types.ts";
import { answeringRunnerWith, asyncRunnerWith, runnerWith } from "../rows/runners.ts";
import { createWrapper } from "../wrapper.ts";
import type { ArmTarget, CodeHostSettle, PullAddress } from "./code-host.types.ts";
import { checkReadsOf, lineReadsOf, mergedReadsOf, nameReadsOf, pullReadsOf, repositoryReadsOf, runReadsOf, workReadsOf } from "./code-host-reads.ts";
import type { HostSeams } from "./code-host-seams.ts";
import { hostSeamsOf } from "./code-host-seams.ts";
import type { Clock } from "./code-host-seams.types.ts";
import { checkWritesOf, noticeWritesOf, pullWritesOf, reviewClaimsOf } from "./code-host-writes.ts";

/** The verdict door and the program that installs it, shipped beside this file. */
const VERDICT_DOOR: VerdictDoor = {
  source: fileURLToPath(new URL("../reviewer/pr-review-verdict.sh", import.meta.url)),
  installer: fileURLToPath(new URL("../reviewer/install-reviewer-bin.sh", import.meta.url)),
};

const notYet = (operation: string, ref: ChangeRef): never => {
  throw new Error(`the GitHub plugin does not ${operation} yet (${ref.id})`);
};

/**
 * The GitHub code host, reading and moving pull requests through the plugin's `gh`. `settle` is how `armMerge` waits for a pull request that may have settled (a test gives none to wait for), and `settle.listenSpawn` what starts a listener's `gh` (a test starts none). `settle.listingDir` is the workers' `gh` folder, which the doctor's repository listing and name reads run as.
 * EVERY OPERATION THE INSTANCE'S LOOP MAKES RUNS THROUGH `deps.execAsync` (the reads of its sweeps and the operations it makes on an event), so the loop goes on while GitHub answers, but `armMerge`, which nothing on the loop calls; `now` is the clock the shared answers are kept by.
 * The operations ticket mode does not make yet say so rather than guess: `readChange` answers `null`, since a caller that acts on it would act on a guess; `requestReview` throws, which the port defines as "the request could not be made"; and `subscribe` delivers nothing, since every reader here polls.
 * `armMerge` reads the pull request back after the arm, since an arm that exited well is not "armed", and a pull request that merged or was queued meanwhile reads as armed.
 * @param rawDependencies the plugin's dependencies
 * @param settle waits for a pull request that may have settled, and starts a listener's `gh`
 * @param now the clock the shared answers are kept by
 */
export function createCodeHost(rawDependencies: PluginDependencies, settle: CodeHostSettle = {}, now: Clock = Date.now): Required<CodeHost> {
  const seams = hostSeamsOf(rawDependencies, now);
  return {
    ...pullReadsOf(seams), ...workReadsOf(seams), ...mergedReadsOf(seams), ...repositoryReadsOf(seams), ...nameReadsOf(seams, settle.listingDir), ...runReadsOf(seams), ...checkReadsOf(seams), ...lineReadsOf(seams),
    ...pullWritesOf(seams), ...noticeWritesOf(seams), ...checkWritesOf(seams), ...reviewClaimsOf(seams),
    ...changePortOf(seams, settle), ...listeningOf(seams, settle.listenSpawn), ...hostPartsOf(seams, settle.listingDir),
  };
}

/**
 * The port's operations on a change. `armMerge` alone runs `gh` synchronously, and nothing on the instance's loop calls it.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.writing runs a write and drops what was read of the repositories it touched
 * @param settle waits for a pull request that may have settled
 */
function changePortOf({ deps, writing }: HostSeams, settle: ArmMergeSeams) {
  const gh = ghRunner(deps);
  return {
    readChange: () => null,
    requestReview: (ref) => notYet("request a review", ref),
    armMerge: (ref) => writing([pullOf(ref).repo], () => isArmedAfterArming({ ...pullOf(ref), run: gh }, settle)),
    subscribe: nothingSubscribed,
  } satisfies Partial<CodeHost>;
}

/** A cancel that does nothing. */
const cancelNothing = (): undefined => undefined;

/** A subscription that is handed no events, and whose cancel does nothing. */
const nothingSubscribed = () => cancelNothing;

function isArmedAfterArming(pull: ArmTarget, settle: ArmMergeSeams): boolean {
  armMergeOf(pull, settle);
  return armedReasonOf(pull) !== null;
}

/**
 * The listener of one pull request, and the counts of the calls made, which a listener's are among.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.counter the count of the calls made
 * @param spawn starts a listener's `gh`
 */
function listeningOf({ deps, counter }: HostSeams, spawn: ListenSpawn | undefined) {
  return {
    readCallCounts: () => counter.read(),
    readAllowances: allowanceReadsOf(deps),
    listenToPull: (url, listener) => listenToPull(url, listener, { env: deps.env, stateDir: deps.stateDir, count: (arguments_) => counter.record(arguments_), spawn }),
  } satisfies Partial<CodeHost>;
}

function hostPartsOf({ deps }: HostSeams, listingDirectory: string | undefined) {
  return {
    repoViewArgs: repositoryViewArguments,
    repoCloneArgs: repositoryCloneArguments,
    verdictDoor: VERDICT_DOOR,
    wrapper: createWrapper(deps),
    repositories: createRepositories(deps, listingDirectory),
    rows: createRows(deps.rows, rowsRunners(deps)),
  } satisfies Partial<CodeHost>;
}

/**
 * The runners row mode's operations use when their caller hands none, and the work gate's executor's process. The first two let `gh`'s stderr through to this process's own, as `execFileSync` did for the callers that moved; the queue's takes the git
 * variables a hook sets off the environment of each call (the dispatcher is started from a worktree), the ones that are set when the call is made.
 * @param dependencies the plugin's dependencies
 */
function rowsRunners(dependencies: PluginDependencies): RowsRunners {
  const echo = dependencies.log;
  return { ...ghRowsRunners(dependencies, echo), ...requestRowsRunners(dependencies) };
}

function ghRowsRunners(dependencies: PluginDependencies, echo: PluginDependencies["log"]): Pick<RowsRunners, "own" | "queue" | "within"> {
  return {
    own: ghRunner(dependencies, { echo }),
    queue: ghRunner(dependencies, { echo, withoutEnv: () => Object.keys(dependencies.env).filter((name) => name.startsWith("GIT_")) }),
    within: (timeoutMs, options) => ghRunner(dependencies, { echo, timeoutMs, ...(options?.withoutGitEnv && { withoutEnv: () => Object.keys(dependencies.env).filter((name) => name.startsWith("GIT_")) }) }),
  };
}

function requestRowsRunners(dependencies: PluginDependencies): Pick<RowsRunners, "gate" | "together" | "with" | "withAsync" | "withAnswer"> {
  return {
    gate: (options) => gateRunner(dependencies, options),
    together: (request) => runGhTogether(dependencies, request),
    with: (request) => runnerWith(dependencies, request),
    withAsync: (request) => asyncRunnerWith(dependencies, request),
    withAnswer: (request) => answeringRunnerWith(dependencies, request),
  };
}

/**
 * A change's address as the port spells it, `owner/name#number`.
 * @param ref the change's reference
 */
function pullOf(ref: ChangeRef): PullAddress {
  const at = ref.id.lastIndexOf("#");
  if (at <= 0 || at === ref.id.length - 1) throw new Error(`a change of the GitHub plugin is addressed owner/name#number, not ${ref.id}`);
  return { repo: ref.id.slice(0, at), number: ref.id.slice(at + 1) };
}
