/**
 * `node scripts/trials/merge-batch.ts measure` (HEY-643): the merge queue's baseline, printed. It reads the board's stored days and, unless `--offline`, the newest `merge_group` runs of each repository. It writes nothing.
 */
import { stateEntryPath } from "../host/host-config.ts";
import { attemptAsync } from "../lib/attempt.ts";
import { activateCodeHost } from "../plugins/activation/activate-host.ts";
import { activeCodeHost } from "../plugins/active.ts";
import { rows } from "../plugins/rows.ts";
import { loadDayCache } from "../ticket-mode/retro-figures/day-cache.ts";
import { codeHostRun } from "../worktree/stranded-branches/code-host-run.ts";
import { baselinesOf, repositoriesOf } from "./measure.ts";
import type { QueueGroup, QueueGroups } from "./measure.types.ts";
import { textOf } from "./measure-text.ts";
import type { Asked, QueueHost, Seams } from "./merge-batch-command.types.ts";

const USAGE = "usage: node scripts/trials/merge-batch.ts measure [--offline] [<state directory>]";
const USAGE_EXIT = 2;

/** Run what `argv` asks through `seams`; answers the exit code. */
export async function mergeBatchCommand(argv: readonly string[], seams: Seams = liveSeams()): Promise<number> {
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
  const groups = asked.isOffline ? {} : await groupsOf(await seams.host(), repositories);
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

/** The merge groups of each of `repositories`, read of `host` one repository at a time. */
async function groupsOf(host: QueueHost, repositories: readonly string[]): Promise<QueueGroups> {
  const groups: Record<string, readonly QueueGroup[] | null> = {};
  for (const repository of repositories) groups[repository] = await repositoryGroupsOf(host, repository);
  return groups;
}

/** The merge groups of `repository` on `host`, or null when their list is refused. */
async function repositoryGroupsOf(host: QueueHost, repository: string): Promise<QueueGroup[] | null> {
  const listed = await attemptAsync(async () => host.queueBranches(repository));
  if (!listed.ok) return null;
  const branches = new Set(listed.value);
  const groups: QueueGroup[] = [];
  for (const branch of branches) groups.push({ branch, runs: await host.branchRuns(repository, branch) });
  return groups;
}

function liveSeams(): Seams {
  return { out: (line) => void process.stdout.write(`${line}\n`), stateDir: () => stateEntryPath(""), days: loadDayCache, host: liveHost };
}

/** The code host the host file names. A host that reads no branch's runs answers each as not read. */
async function liveHost(): Promise<QueueHost> {
  await activateCodeHost();
  const codeHost = activeCodeHost();
  return {
    queueBranches: (repository) => rows().mergeGroupRunsOf({ repo: repository, withConclusion: false, run: codeHostRun() }).map((run) => run.head_branch),
    branchRuns: async (repository, branch) => (await codeHost.readBranchCi?.(repository, branch, new Map())) ?? null,
  };
}
