/** The cores of the `budget run` that break check runs inside, which the board is told it keeps (HEY-655). */
import { attemptAsync } from "../../lib/attempt.ts";
import { CORES_ENV, JOBS_ENV, RUN_ENV } from "../../ticket-mode/jobserver/budget-arguments.ts";
import { liveDependencies } from "../../ticket-mode/jobserver/live-dependencies.ts";
import { onConnection } from "../../ticket-mode/jobserver/share/budget-share.ts";
import type { AskKept } from "./kept-cores.types.ts";
import { heldJobs } from "./share.ts";

/** Ask the board of `environment` to leave the lease of the process `pid` its cores: how many those are, or null when it leaves it as it is, is of an earlier release or does not answer. */
const askBoard: AskKept = async (environment, pid) => {
  const asked = await attemptAsync(() => onConnection(liveDependencies(environment), (client) => client.keep(pid)));
  return asked.ok && asked.value.ok ? asked.value.jobs : null;
};

/**
 * `environment` with no more cores than the board says the `budget run` it is in now holds, by `ask`: a run that gave some back before its break check started still reads what it was first told, and its copies
 * are held to what is booked. As it is outside a `budget run`, and where the board says nothing.
 */
export async function keptEnvironment(environment: NodeJS.ProcessEnv, ask: AskKept = askBoard): Promise<NodeJS.ProcessEnv> {
  const outer = Number(environment[RUN_ENV]?.split(":", 1)[0]);
  const kept = outer > 0 ? await ask(environment, outer) : null;
  if (kept === null || kept >= heldJobs(environment)) return environment;
  const jobs = String(kept);
  return { ...environment, [JOBS_ENV]: jobs, ...(environment[CORES_ENV] !== undefined && { [CORES_ENV]: jobs }) };
}
