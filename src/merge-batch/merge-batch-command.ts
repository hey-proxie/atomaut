/**
 * `node scripts/trials/merge-batch.ts` (HEY-643): `simulate` is `simulate-command.ts`'s, `measure` prints the merge queue's baseline, and `shadow` replays the same history through both queue rules. Both read the board's stored days and, unless `--offline`, the newest `merge_group` runs of each repository; `shadow` then also reads the files of each merged pull request. Neither writes anything.
 */
import { stateEntryPath } from "../host/host-config.ts";
import { attempt, attemptAsync, messageOf } from "../lib/attempt.ts";
import { activateCodeHost } from "../plugins/activation/activate-host.ts";
import { activeCodeHost } from "../plugins/active.ts";
import type { BranchCiRun, CodeHost } from "../plugins/contracts/code-host.ts";
import { rows } from "../plugins/rows.ts";
import { loadDayCache } from "../ticket-mode/retro-figures/day-cache.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";
import { codeHostRun } from "../worktree/stranded-branches/code-host-run.ts";
import { baselinesOf, repositoriesOf } from "./measure.ts";
import type { QueueGroup, QueueGroups } from "./measure.types.ts";
import { textOf } from "./measure-text.ts";
import type { Asked, FileRead, QueueHost, Reading, Replaying, Seams, Stored } from "./merge-batch-command.types.ts";
import { historyOf, pullsOf, shadowOf } from "./shadow.ts";
import { shadowText } from "./shadow-text.ts";
import { simulateCommand } from "./simulate-command.ts";

const USAGE = "usage: node scripts/trials/merge-batch.ts measure|shadow [--offline] [<state directory>] | simulate [<scenario>]";
/** The most files one page of a pull request's listing holds. A full page may not be the whole list, which is then not known. */
const FILES_PAGE = 100;
const USAGE_EXIT = 2;

/** Run what `argv` asks through `seams`; answers the exit code. */
export async function mergeBatchCommand(argv: readonly string[], seams: Seams = liveSeams()): Promise<number> {
  const simulated = argv[0] === "simulate" ? simulateCommand(argv.slice(1), seams.out) : null;
  if (simulated !== null) return simulated;
  const asked = askedOf(argv);
  if (asked !== null) return report(asked, seams);
  seams.out(USAGE);
  return USAGE_EXIT;
}

/** Print the baseline or the shadow report, as `asked`, read and printed through `seams`; answers the exit code. */
async function report(asked: Asked, seams: Seams): Promise<number> {
  const stateDirectory = asked.stateDirectory ?? seams.stateDir();
  const days = seams.days(stateDirectory);
  const repositories = repositoriesOf(days);
  if (repositories.length === 0) {
    seams.out(`${stateDirectory} holds no stored day of merged pull requests; the board stores them when \`retro\` reads its figures`);
    return 1;
  }
  await printed(asked, { days, repositories }, seams);
  return 0;
}

/** Read what the command `asked` for needs beside the days of `stored`, and print it through `seams`. */
async function printed(asked: Asked, stored: Stored, seams: Seams): Promise<void> {
  const { days, repositories } = stored;
  const host = asked.isOffline ? null : await seams.host();
  const groups = host === null ? {} : await groupsOf({ host, seams }, repositories);
  const baselines = baselinesOf(days, groups);
  if (asked.command === "measure") print(textOf(baselines), seams);
  else for (const { repository, cost } of baselines) replay({ repository, days, host, perRun: cost?.runnerMinutes.median ?? null }, seams);
}

/** Print the shadow report of the repository `one` names through `seams`. */
function replay(one: Replaying, seams: Seams): void {
  const { repository, days, host, perRun } = one;
  const history = historyOf(pullsOf(days, repository), host === null ? new Map() : filesOf({ host, seams }, repository, days));
  const lines = history === null ? ["  not replayed: no merged pull request that the queue never removed has an approval, so no run can be timed"] : shadowText(shadowOf(history), perRun);
  print([repository, ...lines, ""], seams);
}

/** The files of each merged pull request of `repository` in `days`, by number, read of the `reading`'s host, without those not read; how many were refused is said there too. */
function filesOf(reading: Reading, repository: string, days: DayCache): Map<number, readonly string[]> {
  const { host, seams } = reading;
  const reads = pullsOf(days, repository).map(({ number }): FileRead => ({ number, read: attempt(() => host.changedFiles(repository, number)) }));
  const refused = reads.flatMap(({ read }) => (read.ok ? [] : [read.error]));
  if (refused.length > 0) seams.out(`${repository}: the files of ${refused.length} pull requests were not read, the first because: ${messageOf(refused[0])}`);
  return new Map(reads.flatMap(wholeList));
}

/** Say each of `lines` through `seams`. */
function print(lines: readonly string[], seams: Seams): void {
  for (const line of lines) seams.out(line);
}

/**
 * What the command line asks, or null when it is not understood: `command` is `measure` or `shadow`, and `rest` holds `--offline` and the state folder. PURE.
 */
function askedOf([command, ...rest]: readonly string[]): Asked | null {
  const [stateDirectory, ...more] = rest.filter((argument) => argument !== "--offline");
  const isNotUnderstood = stateDirectory?.startsWith("-") || more.length > 0;
  if (isNotUnderstood || !isReport(command)) return null;
  return { command, isOffline: rest.includes("--offline"), stateDirectory };
}

const isReport = (command: string | undefined): command is Asked["command"] => command === "measure" || command === "shadow";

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

/** The three reads of the code host the host file names. */
async function liveHost(): Promise<QueueHost> {
  await activateCodeHost();
  return queueHostOf(activeCodeHost(), { queueBranches: queueBranchesOf, changedFiles: changedFilesOf });
}

/** The number and files of the pull request of `file` whose whole list was read, and nothing of any other. PURE. */
function wholeList(file: FileRead): [number, readonly string[]][] {
  const { number, read } = file;
  if (!read.ok || read.value === null) return [];
  return read.value.length < FILES_PAGE ? [[number, read.value]] : [];
}

/** The head branch of each of the newest `merge_group` runs of `repository`, as the code host lists them. */
function queueBranchesOf(repository: string): string[] {
  return rows().mergeGroupRunsOf({ repo: repository, withConclusion: false, run: codeHostRun() }).map((run) => run.head_branch);
}

/** The first page of the files pull request `number` of `repository` changes, or null when the host answers no list. */
const changedFilesOf = (repository: string, number: number): string[] | null => rows().changedFilesPageOf({ repo: repository, number, perPage: FILES_PAGE, run: codeHostRun() });

/**
 * The reads of `codeHost`, beside the `lists` its rows give. Every run of a branch is asked with its jobs, and a host that reads no branch's runs answers each as not read.
 */
export function queueHostOf(codeHost: Pick<CodeHost, "readBranchCi">, lists: Omit<QueueHost, "branchRuns">): QueueHost {
  return { ...lists, branchRuns: async (repository, branch) => (await codeHost.readBranchCi?.(repository, branch, new Map())) ?? null };
}
