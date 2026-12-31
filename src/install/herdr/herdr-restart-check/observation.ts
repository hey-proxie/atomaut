/** What the restart and the board's own restart pass over it showed. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readAgentsAsync } from "../../../agents/herdr-agents.ts";
import type { PoolContext } from "../../../ticket-mode/pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../../../ticket-mode/pool/pool-herdr.ts";
import { runPlace } from "../../../ticket-mode/pool/pool-state.ts";
import { readScreen } from "../../../ticket-mode/pool-resume/agent-pane.ts";
import { resumeAfterRestart } from "../../../ticket-mode/pool-resume/pool-resume.ts";
import { readRestart, RESTARTS_FILE } from "../../../ticket-mode/pool-resume/restart-reading.ts";
import { asked, awaitAnswer, CheckFailedError, isReadyWithin, LOOK_MS, restartUnit } from "../herdr-restart-scratch.ts";
import type { Scratch } from "../herdr-restart-scratch.types.ts";
import type { AgentRow, CollectedWork, Observation, RunState } from "./observation.types.ts";
import { contextWithStandIns, entryOf, KEYS, missingAt } from "./stand-ins.ts";

/** Puts the stand-ins of `scratch` up, restarts its unit under them, and runs the board's restart pass once. */
export async function observe(scratch: Scratch): Promise<Observation> {
  const context = await contextWithStandIns(scratch);
  await readRestart(context);
  const startedBefore = recordedStart(context);
  const before = await statesOf(context, scratch);
  const log = await resumedLog(context, await restartedStatus(context, scratch));
  await promptsArrived(context, scratch);
  const after = await statesOf(context, scratch);
  const runs = Object.fromEntries(KEYS.map((key) => [key, { before: before[key], after: after[key] }]));
  return { herdrStartedAt: { before: startedBefore, after: recordedStart(context) }, runs, log };
}

/** When herdr started, as the restart record of `context` holds it now. */
const recordedStart = (context: PoolContext): string | null => JSON.parse(readFileSync(join(context.settings.stateDir, "tickets", RESTARTS_FILE), "utf8")).herdrStartedAt;

/** What each stand-in run of `context` shows now in the herdr of `scratch`. */
async function statesOf(context: PoolContext, scratch: Scratch): Promise<Readonly<Record<string, RunState>>> {
  const rows: readonly AgentRow[] = JSON.parse(await asked(scratch, ["agent", "list"])).result.agents;
  return Object.fromEntries(await Promise.all(KEYS.map(async (key) => [key, await stateOf(context, key, rows)] as const)));
}

/** What the stand-in run of `key` in `context` shows now, its agent taken from herdr's `rows`. */
async function stateOf(context: PoolContext, key: string, rows: readonly AgentRow[]): Promise<RunState> {
  const entry = entryOf(context, key);
  const agent = rows.find((row) => row.workspace_id === entry.workspace) ?? null;
  return { agent, screen: await readScreen(context, runPlace(context, entry)), entry, prompts: promptsIn(context, key) };
}

/** The lines of the prompts sent to the run of `key` in `context`, none when the stand-in wrote none. */
function promptsIn(context: PoolContext, key: string): string[] {
  const path = join(runPlace(context, entryOf(context, key)).folder, "prompts.txt");
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line !== "") : [];
}

/** Restarts the unit of `scratch`, waits for its herdr and the restored stand-ins of `context`, and reads the status of each run as the watch pass does. */
async function restartedStatus(context: PoolContext, scratch: Scratch): Promise<ReadonlyMap<string, string>> {
  await restartUnit(scratch);
  await awaitAnswer(scratch, "after the restart");
  const lost = await missingAt(context, scratch, 2);
  if (lost !== null) throw new CheckFailedError(`herdr restored no pane for ${lost} after the restart`);
  return statusByLabel(context);
}

/** The status of each run herdr lists to `context`, by label. */
async function statusByLabel(context: PoolContext): Promise<ReadonlyMap<string, string>> {
  const agents = await readAgentsAsync({ run: (arguments_) => context.herdrCall(arguments_, HERDR_CALL_MS), ...context.session });
  if (agents === null) throw new CheckFailedError("herdr's listing could not be read after the restart");
  return new Map(agents.map((agent) => [agent.label, agent.status]));
}

/** Runs the board's restart pass over `context` on `status`, once. @returns what it logged */
const resumedLog = (context: PoolContext, status: ReadonlyMap<string, string>): Promise<string[]> => stderrLinesOf(async () => {
  await resumeAfterRestart(context, status);
});

/** Runs `work`, and returns the lines it wrote to standard error, where the board's log goes, instead of writing them. */
async function stderrLinesOf(work: CollectedWork): Promise<string[]> {
  const written: string[] = [];
  await withStderrInto(written, work);
  return written.join("").split("\n").filter((line) => line !== "");
}

/** Runs `work` with standard error collected into `written`. */
async function withStderrInto(written: string[], work: CollectedWork): Promise<void> {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
    await work();
  } finally {
    process.stderr.write = write;
  }
}

/** Waits for each stand-in of `context` to have written what it was sent, then once more, as `scratch` waits, so a second prompt would show too. A run sent nothing is left for the report to say. */
async function promptsArrived(context: PoolContext, scratch: Scratch): Promise<void> {
  await isReadyWithin(scratch, () => KEYS.every((key) => promptsIn(context, key).length > 0));
  await scratch.wait(LOOK_MS);
}
