// @ts-check
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { ok, failed } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { shellPreflight, runPreflights } from "../../../ticket-mode/pool/preflight.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";

/**
 * Each command of `tickets.preflight`, run now as the pool runs it before a start: a pass, or a failure with what the command printed, since a run starts only
 * while all of them pass. Nothing is run, and nothing said, on a host that names none. One command at a time, each its own line.
 *
 * @param settings the host's ticket settings, whose `preflight` commands are run; null when there are none
 * @param dependencies the doctor's dependencies, where a `preflight` runner can replace the shell one
 */
export async function preflightChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Promise<Check[]> {
  const exec = dependencies.preflight ?? shellPreflight;
  const checks: Check[] = [];
  const commands = settings?.preflight ?? [];
  for (const command of commands) {
    const result = await runPreflights([command], exec);
    checks.push(result.ok ? ok(`preflight ${command.name}`, "passes, so runs may start")
      : failed(`preflight ${command.name}`, result.reason, "fix what it says: the board starts no run while it fails"));
  }
  return checks;
}
