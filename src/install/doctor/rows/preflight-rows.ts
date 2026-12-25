// @ts-check
import type { TicketSettings } from "../../../ticket-mode/settings/settings.ts";
import type { DoctorDeps } from "../doctor-dependencies.types.ts";
import { type Check, ok, failed } from "./check-row.ts";
import { shellPreflight, runPreflights } from "../../../ticket-mode/pool/preflight.ts";

/**
 * Each command of `tickets.preflight`, run now as the pool runs it before a start: a pass, or a failure with what the command printed, since a run starts only
 * while all of them pass. Nothing is run, and nothing said, on a host that names none. One command at a time, each its own line.
 *
 * @param settings the host's ticket settings, whose `preflight` commands are run; null when there are none
 * @param deps the doctor's dependencies, where a `preflight` runner can replace the shell one
 */
export async function preflightChecks(settings: TicketSettings | null, deps: DoctorDeps): Promise<Check[]> {
  const exec = deps.preflight ?? shellPreflight;
  const checks: Check[] = [];
  for (const command of settings?.preflight ?? []) {
    const result = await runPreflights([command], exec);
    checks.push(result.ok ? ok(`preflight ${command.name}`, "passes, so runs may start")
      : failed(`preflight ${command.name}`, result.reason, "fix what it says: the board starts no run while it fails"));
  }
  return checks;
}
