/**
 * `node scripts/trials/merge-batch.ts simulate [<scenario>]` (HEY-643): the named scenarios run and their logs printed. It reads nothing and writes nothing.
 */
import { SCENARIOS } from "./scenarios.ts";
import type { Print } from "./simulate-command.types.ts";
import { simulationText } from "./simulation-text.ts";
import { simulate } from "./simulator.ts";

/** Print the scenario `names` names, or every one, through `out`; answers the exit code, and null when the line is not understood. */
export function simulateCommand(names: readonly string[], out: Print): number | null {
  const known = Object.entries(SCENARIOS);
  const asked = known.filter(([name]) => names.length === 0 || name === names[0]);
  if (names.length > 1 || asked.length === 0) return null;
  for (const [name, scenario] of asked) {
    for (const line of [name, ...simulationText(simulate(scenario))]) out(line);
  }
  return 0;
}
