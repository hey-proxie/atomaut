/** What the update moves and writes down: the install's migration, the drain, the clock and the status file. */
import { join } from "node:path";

import { migrateThroughCurrent } from "../../migration/update-units-program.ts";
import { hostFilePath, TOOL_ROOT } from "../../paths.ts";
import { migrateInstall } from "../../tool-copy/tool-migrate.ts";
import { toolDirectory } from "../../tool-copy/tool-versions.ts";
import type { UpdateDependencies } from "../index.types.ts";
import { clearDrain, drainPath, readDrain, writeDrain } from "../update-drain.ts";
import { updateStatusPath, writeUpdateStatus } from "../update-safety.ts";
import type { WiringFacts } from "../wiring.types.ts";

export function recordDependencies(wired: WiringFacts): Pick<UpdateDependencies, "migrate" | "drain" | "maxDeferHours" | "now" | "status"> {
  return {
    ...migrateDependencies(wired),
    ...drainDependencies(wired),
    now: () => Date.now(),
    ...statusDependencies(wired),
  };
}

function migrateDependencies({ home, services, settings }: WiringFacts): Pick<UpdateDependencies, "migrate"> {
  const tool = toolDirectory(process.env, home);
  return {
    migrate: () => migrateThroughCurrent({
      tool, oldRoot: TOOL_ROOT,
      inProcess: () => migrateInstall({ oldRoot: TOOL_ROOT, tool, home, env: process.env, services, hostPath: hostFilePath(process.env), binDir: settings?.binDir ?? join(home, ".local", "bin") }),
    }),
  };
}

function drainDependencies({ home, settings }: WiringFacts): Pick<UpdateDependencies, "drain" | "maxDeferHours"> {
  const drainFile = drainPath(process.env, home);
  return {
    drain: { read: () => readDrain(drainFile), write: (record) => writeDrain(drainFile, record), clear: () => clearDrain(drainFile) },
    maxDeferHours: settings?.updateMaxDeferHours ?? 2,
  };
}

function statusDependencies({ home }: WiringFacts): Pick<UpdateDependencies, "status"> {
  const statusPath = updateStatusPath(process.env, home);
  return { status: { write: (status) => writeUpdateStatus(statusPath, status) } };
}
