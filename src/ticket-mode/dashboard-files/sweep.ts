/**
 * The dashboard-files source of the board's signals (HEY-534). At each tracker refresh, on the host that has the store, it reads the record the last `atomaut update` left of the dashboards it could not install, and lists
 * each. It reads one small local file and never asks the code host.
 * @module
 */
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { defaultPlace } from "../../monitoring/install-program.ts";
import { PROBLEMS_FILE, problemsIn } from "../../monitoring/project-dashboards/problems.ts";
import type { Place } from "../../monitoring/install.types.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { signalsOf } from "./signals.ts";

const SOURCE = "dashboard-files";

/**
 * Write the `dashboard-files` signals of `context`'s board: none on a host with no store, and none with no record. THROWS on a record that cannot be read.
 * @param context the board
 * @param context.settings its settings
 * @param place where the store is installed
 */
export async function syncDashboardFiles({ settings }: Pick<PoolContext, "settings">, place: Place = defaultPlace()): Promise<void> {
  const record = await isStore(place) ? await textOf(join(place.dir, PROBLEMS_FILE)) : null;
  write(settings.stateDir, signalsOf(problemsIn(record)));
}

/** Whether `place` has a store now: the collector's unit, which an uninstall removes, and the compose file. */
async function isStore(place: Place): Promise<boolean> {
  const needed = [join(place.unitDir, "monitoring-vector.service"), join(place.dir, "compose.yaml")];
  const found = await Promise.all(needed.map((path) => unlessAbsent(stat(path))));
  return found.every((each) => each !== null);
}

const textOf = (path: string): Promise<string | null> => unlessAbsent(readFile(path, "utf8"));

/** What `read` gives, or null when there is no such file; any other failure is THROWN. */
async function unlessAbsent<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Write `signals` as this source's list in `stateDirectory`. Nothing is written while nothing is, and was not, listed. */
function write(stateDirectory: string, signals: readonly BoardSignal[]): void {
  if (signals.length > 0 || loadSignals(stateDirectory).some(({ kind }) => kind === "dashboard-not-installed")) setSignals(stateDirectory, SOURCE, signals);
}
