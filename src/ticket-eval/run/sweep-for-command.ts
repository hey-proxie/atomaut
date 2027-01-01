/**
 * What every `atomaut eval` command does first: removes what a crashed `run` left. A host with no readable host file has run none from here, so it is left alone.
 */
import { sweepCrashedRuns } from "./leftovers.ts";

export async function sweepForCommand(): Promise<string[]> {
  try {
    const { readTicketSettings } = await import("../../ticket-mode/settings/host-file-reading.ts");
    return sweepCrashedRuns(readTicketSettings().stateDir);
  } catch (error) {
    return [`a crashed run's leftovers were not looked for: ${(error as Error).message.split("\n", 1)[0]}`];
  }
}
