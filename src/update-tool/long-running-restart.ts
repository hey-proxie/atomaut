/** The restart of the long-running units once the checkout or its `node_modules` changed: their names are read before the move. */

import { execFileSync } from "node:child_process";

import { thrownFields } from "../lib/thrown.ts";
import { assertServiceManagerAllowed } from "../plugins/programs/service-manager-under-tests.ts";
import type { RestartDependencies, RestartUnitOptions } from "../update-tool.types.ts";

/**
 * `systemctl`'s exit status for a unit it has no file for: a host with no `messaging` key has no listener, and nothing runs the old version to restart.
 */
const NOT_INSTALLED = 5;

/**
 * The long-running units' rendered names, read BEFORE the checkout moves: after it, `import()` would load the NEW tree's modules into this old process, and a
 * module that changed its exports would fail the restart this exists for. A host that cannot name them (no `units` declaration) is TOLD so and restarts none; the
 * move itself stands.
 * @returns
 */
export async function longRunningUnits(): Promise<string[]> {
  try {
    const names = await renderedLongRunningNames();
    return names;
  } catch (error) {
    console.error(`CANNOT NAME THE LONG-RUNNING UNITS (${String(thrownFields(error).message ?? error).split("\n", 1)[0]}): none will be restarted if the checkout moves.`);
    return [];
  }
}

async function renderedLongRunningNames(): Promise<string[]> {
  const { readUnitsDeclaration } = await import("../host/host-config.ts");
  const { LONG_RUNNING_TEMPLATES, renderedName } = await import("../host-config/unit-templates.ts");
  const { prefix } = readUnitsDeclaration();
  return LONG_RUNNING_TEMPLATES.map((template) => renderedName(template, prefix));
}

/**
 * `try-restart` EACH LONG-RUNNING UNIT, because a process holding the old modules is a second version. It does nothing to a unit that is not running (a host
 * with no `messaging` key has no listener). A restart that fails is SAID on stderr and does not undo the move: the checkout is the version, and the listener
 * keeps running the old one until somebody reads this line.
 * @param units the list of string
 * @param [deps] `systemctl` and where the lines go
 * @param deps.exec the function
 * @param deps.out the Pick
 */
export function restartLongRunning(units: string[], { exec = execService, out = console }: RestartDependencies = {}) {
  for (const unit of units) restartUnit({ unit, exec, out });
}

/** `execFileSync` for the service manager, as `file` with `commandArguments` and `options`: a test run is refused before anything starts (HEY-373). */
function execService(file: string, commandArguments: string[], options: object): unknown {
  assertServiceManagerAllowed(file, commandArguments);
  return execFileSync(file, commandArguments, options);
}

function restartUnit({ unit, exec, out }: RestartUnitOptions): void {
  try {
    exec("systemctl", ["--user", "try-restart", unit], { encoding: "utf8", stdio: ["ignore", "inherit", "pipe"] });
    out.log(`restarted ${unit} (try-restart) so it runs the version above`);
  } catch (error) {
    if (thrownFields(error).status === NOT_INSTALLED) {
      out.log(`${unit} is not installed; nothing to restart`);
      return;
    }
    out.error(`COULD NOT RESTART ${unit}: ${String(thrownFields(error).message ?? error)}. It still runs the PREVIOUS atomaut version.`);
  }
}
