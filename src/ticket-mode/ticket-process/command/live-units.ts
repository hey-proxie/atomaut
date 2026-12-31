// @ts-check
/** Which units of ticket processes live now, as systemd's user manager says. */
import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import type { ProcessDependencies } from "../command.types.ts";
import { RefusalError } from "./refusal.ts";

/** Whether the unit `unit` is one of the live units of ticket processes, read through `dependencies`. THROWS {@link RefusalError} where systemd's user manager does not answer. */
export async function isLive(dependencies: ProcessDependencies, unit: string): Promise<boolean> {
  const live = await liveUnits(dependencies);
  return live.includes(unit);
}

/** The live units of ticket processes, read through `machine`. THROWS {@link RefusalError} where systemd's user manager does not answer. */
export async function liveUnits({ machine }: ProcessDependencies): Promise<readonly string[]> {
  const read = await attemptAsync(() => machine.liveUnits());
  if (read.ok) return read.value;
  throw new RefusalError(`a ticket process needs systemd's user manager, which does not answer here (${messageOf(read.error)})`);
}
