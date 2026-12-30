// @ts-check
/** A wait on a CI run, one of its jobs or one of its artifacts, read from the code host. */
import type { CiRun } from "../../../plugins/contracts/code-host.ts";
import { judgeArtifact,judgeJob, judgeWholeRun } from "../ci-run-judge.ts";
import type { CiJudged } from "../ci-run-judge.types.ts";
import type { CiRunWait, Reading } from "../index.types.ts";
import type { WaitSeams } from "../wait-read.types.ts";
import { unreadable, whyOf } from "./read-values.ts";

export async function readCiRun(wait: CiRunWait, seams: WaitSeams): Promise<Reading> {
  const run = await ciRunOrWhy(wait, seams);
  if (typeof run === "string") return unreadable(wait, run);
  const judged = await judgeCiRead(wait, run, seams);
  return typeof judged === "string" ? unreadable(wait, judged) : { wait, run, ...judged };
}

/**
 * The run the code host reads, or why it cannot be read. Never throws.
 * @param wait the run, job or artifact item
 * @param seams the code host's run read
 */
async function ciRunOrWhy(wait: CiRunWait, seams: WaitSeams): Promise<CiRun | string> {
  try {
    return seams.codeHost.readCiRun === undefined ? "the code host cannot read a CI run (it is older than contract 1.17)" : runOrWhy(await seams.codeHost.readCiRun(wait.repository, wait.runId));
  } catch (error) {
    return whyOf(error);
  }
}

function runOrWhy(run: CiRun | null): CiRun | string {
  return run === null ? "the code host could not read the run" : run;
}

/** Why a job or artifact of a run cannot be read with a code host that does not report it. */
const OLDER_HOST = "the code host is older than contract 4.14, so it cannot read a run's jobs or artifacts";

/**
 * The item judged from the run read, or why it cannot be. The artifacts are read AFTER the run: in the other order an artifact uploaded between the two reads of a run that then completes would be reported missing.
 * @param wait the run, job or artifact item
 * @param run the run as just read
 * @param seams the code host's artifact read, the time and what the worker was told
 * @returns the judged item, or why it could not be judged
 */
async function judgeCiRead(wait: CiRunWait, run: CiRun, seams: WaitSeams): Promise<CiJudged | string> {
  if (wait.job !== undefined) return run.jobList === undefined ? OLDER_HOST : judgeJob(run, run.jobList, wait.job);
  if (wait.artifact === undefined) return judgeWholeRun(wait, run, { now: (seams.now ?? Date.now)(), told: seams.stuckTold ?? (() => false) });
  if (seams.codeHost.readRunArtifacts === undefined || !run.startedAt) return OLDER_HOST;
  const artifacts = await seams.codeHost.readRunArtifacts(wait.repository, wait.runId, wait.artifact);
  return artifacts === null ? "the code host could not read the run's artifacts" : judgeArtifact(run, run.startedAt, artifacts);
}
