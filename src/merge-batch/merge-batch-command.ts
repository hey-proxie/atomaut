/**
 * `node scripts/trials/merge-batch.ts` (HEY-643): `simulate` is `simulate-command.ts`'s, and `measure` prints the merge queue's baseline. `measure` reads the board's stored days and, unless `--offline`, the newest `merge_group` runs of each repository. It writes nothing.
 */
import { stateEntryPath } from "../host/host-config.ts";
import { attemptAsync, messageOf } from "../lib/attempt.ts";
import { activateCodeHost } from "../plugins/activation/activate-host.ts";
import { activeCodeHost } from "../plugins/active.ts";
import type { BranchCiRun, CodeHost } from "../plugins/contracts/code-host.ts";
import { rows } from "../plugins/rows.ts";
import { loadDayCache } from "../ticket-mode/retro-figures/day-cache.ts";
import { codeHostRun } from "../worktree/stranded-branches/code-host-run.ts";
import { baselinesOf, repositoriesOf } from "./measure.ts";
import type { QueueGroup, QueueGroups } from "./measure.types.ts";
import { textOf } from "./measure-text.ts";
import type { Asked, QueueHost, Reading, Seams } from "./merge-batch-command.types.ts";
import { simulateCommand } from "./simulate-command.ts";

const USAGE = "usage: node scripts/trials/merge-batch.ts measure [--offline] [<state directory>] | simulate [<scenario>]";
const USAGE_EXIT = 2;

/** Run what `argv` asks through `seams`; answers the exit code. */
export async function mergeBatchCommand(argv: readonly string[], seams: Seams = liveSeams()): Promise<number> {
  const simulated = argv[0] === "simulate" ? simulateCommand(argv.slice(1), seams.out) : null;
  if (simulated !== null) return simulated;
  const asked = askedOf(argv);
  if (asked !== null) return measure(asked, seams);
  seams.out(USAGE);
  return USAGE_EXIT;
}

/** Print the baseline as `asked`, read and printed through `seams`; answers the exit code. */
async function measure(asked: Asked, seams: Seams): Promise<number> {
  const stateDirectory = asked.stateDirectory ?? seams.stateDir();
  const days = seams.days(stateDirectory);
  const repositories = repositoriesOf(days);
  if (repositories.length === 0) {
    seams.out(`${stateDirectory} holds no stored day of merged pull requests; the board stores them when \`retro\` reads its figures`);
    return 1;
  }
  const groups = asked.isOffline ? {} : await groupsOf({ host: await seams.host(), seams }, repositories);
  print(textOf(baselinesOf(days, groups)), seams);
  return 0;
}

/** Say each of `lines` through `seams`. */
function print(lines: readonly string[], seams: Seams): void {
  for (const line of lines) seams.out(line);
}

/**
 * What the command line asks, or null when it is not understood: `command` is `measure`, and `rest` holds `--offline` and the state folder. PURE.
 */
function askedOf([command, ...rest]: readonly string[]): Asked | null {
  const [stateDirectory, ...more] = rest.filter((argument) => argument !== "--offline");
  if (command !== "measure" || more.length > 0 || stateDirectory?.startsWith("-")) return null;
  return { isOffline: rest.includes("--offline"), stateDirectory };
}

/** The merge groups of each of `repositories`, read of the `reading`'s host one repository at a time. */
async function groupsOf(reading: Reading, repositories: readonly string[]): Promise<QueueGroups> {
  const groups: Record<string, readonly QueueGroup[] | null> = {};
  for (const repository of repositories) groups[repository] = await repositoryGroupsOf(reading, repository);
  return groups;
}

/** The merge groups of `repository` on `host`, or null when their list is refused, which is said through `seams` with the host's reason. */
async function repositoryGroupsOf({ host, seams }: Reading, repository: string): Promise<QueueGroup[] | null> {
  const listed = await attemptAsync(async () => host.queueBranches(repository));
  if (!listed.ok) {
    seams.out(`${repository}: its merge_group runs were not read: ${messageOf(listed.error)}`);
    return null;
  }
  const branches = new Set(listed.value);
  const groups: QueueGroup[] = [];
  for (const branch of branches) groups.push(...groupsOn(branch, await host.branchRuns(repository, branch)));
  return groups;
}

/**
 * The merge groups on `branch`, one for each head of its `runs`: a pull request queued again on an unmoved base takes the same branch. A branch whose runs were not read, or that has none, is one group not read. PURE.
 */
function groupsOn(branch: string, runs: readonly BranchCiRun[] | null): QueueGroup[] {
  if (runs === null || runs.length === 0) return [{ branch, runs: null }];
  return Map.groupBy(runs, ({ headSha }) => headSha).values().map((own) => ({ branch, runs: own })).toArray();
}

function liveSeams(): Seams {
  return { out: (line) => void process.stdout.write(`${line}\n`), stateDir: () => stateEntryPath(""), days: loadDayCache, host: liveHost };
}

/** The two reads of the code host the host file names. */
async function liveHost(): Promise<QueueHost> {
  await activateCodeHost();
  return queueHostOf(activeCodeHost(), queueBranchesOf);
}

/** The head branch of each of the newest `merge_group` runs of `repository`, as the code host lists them. */
function queueBranchesOf(repository: string): string[] {
  return rows().mergeGroupRunsOf({ repo: repository, withConclusion: false, run: codeHostRun() }).map((run) => run.head_branch);
}

/**
 * The reads of `codeHost`, its merge groups listed by `queueBranches`. Every run of a branch is asked with its jobs, and a host that reads no branch's runs answers each as not read.
 */
export function queueHostOf(codeHost: Pick<CodeHost, "readBranchCi">, queueBranches: QueueHost["queueBranches"]): QueueHost {
  return { queueBranches, branchRuns: async (repository, branch) => (await codeHost.readBranchCi?.(repository, branch, new Map())) ?? null };
}
