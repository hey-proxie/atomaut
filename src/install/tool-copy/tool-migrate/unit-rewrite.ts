/** The units whose text is not what it would be now: rewritten, re-pointed from the old home, and the service manager told. */
import { attempt } from "../../../lib/attempt.ts";
import type { Warn } from "../../migration/index.types.ts";
import type { Environment } from "../../paths.types.ts";
import type { ServiceDependencies, Unit } from "../../service.ts";
import { hasOldUnit, oldUnitNames, prepareUnit, SERVICE_NAMES, ServiceRefusalError, unitFor, UPDATER } from "../../service.ts";
import { unitEnvironment } from "../../service/unit-environment.ts";
import { repointUnitHomes } from "../../service/unit-home-references.ts";
import { reloadRewrittenUnits, reloadSystemdManager } from "./unit-reload.ts";
import type { Rewriting, Rewritten } from "./unit-rewrite.types.ts";

/**
 * Rewrite the units whose text is not what it would be now, re-point the others that name the old home, and tell the service manager. The auto-update's old unit is about to go, so it is left.
 * @param how the services, the entry the units run through, the environment, and where warnings go
 * @returns the lines to say
 */
export function rewriteStaleUnits(how: Rewriting): string[] {
  const { services, warn } = how;
  const changed = rewriteUnits(services, warn);
  const repointed = repointUnitHomes(services, warn, [oldUnitNames(UPDATER).systemd]);
  if (changed.length > 0) return [...reloadRewrittenUnits(changed, how), ...repointed];
  if (repointed.length > 0) reloadSystemdManager(services, warn);
  return repointed;
}

/** Rewrite each unit registered with `services` whose text differs from what it would be now, saying on `warn` what could not be put in place. herdr's unit is written here though it is not enabled or started, so a herdr that dies or a reboot never has the instance spawn a server inside its own cgroup; starting it is `atomaut start herdr`'s. @returns the units rewritten */
function rewriteUnits(services: ServiceDependencies, warn: Warn): Rewritten[] {
  const changed: Rewritten[] = [];
  for (const name of SERVICE_NAMES) {
    const unit = wanted(name, services);
    if (unit !== null && isUnitStanding(name, unit, services) && didRewriteUnit(unit, services, warn)) changed.push({ name, unit });
  }
  return changed;
}

/**
 * Whether the unit wanted for `name` is one to rewrite: it stands on disk, or is herdr's, whose unit stands
 * whether or not it does, because the instance's unit `Want=`s it and `ensureSession` starts it. Not while herdr
 * still runs in its old-named unit (HEY-280): the instance's next restart would start a second server beside it.
 * @param name the service's name
 * @param unit the unit wanted for the service
 * @param services the service seams that say what stands
 * @returns whether the unit is one to rewrite
 */
function isUnitStanding(name: (typeof SERVICE_NAMES)[number], unit: Unit, services: ServiceDependencies): boolean {
  return services.exists(unit.path) || (name === "herdr" && !hasOldUnit(name, services));
}

/** Put what `unit` runs in place and write its stale files, saying on `warn` what could not be put in place with `services`. @returns whether a file changed */
const didRewriteUnit = (unit: Unit, services: ServiceDependencies, warn: Warn): boolean => didPrepare(unit, services, warn) && didWriteStaleFiles(unit, services);

/**
 * Whether what `unit` runs is in place, put there with `services`. A unit with nothing to run is left as it is, quietly, as one `wanted` refuses is; a copy that could not be made is said on `warn`, and
 * the unit keeps naming what is there.
 */
function didPrepare(unit: Unit, services: ServiceDependencies, warn: Warn): boolean {
  const ready = attempt(() => prepareUnit(unit, services));
  if (!ready.ok && !(ready.error instanceof ServiceRefusalError)) warn(`atomaut update: ${unit.id} was not rewritten: ${(ready.error as Error).message}`);
  return ready.ok;
}

/** Write each of `unit`'s files that differs from what `services` reads, and say whether any did. */
function didWriteStaleFiles(unit: Unit, services: ServiceDependencies): boolean {
  const files = [{ path: unit.path, text: unit.text }, ...(unit.companion === null ? [] : [unit.companion])];
  const stale = files.filter((file) => services.read(file.path) !== file.text);
  for (const file of stale) services.write(file.path, file.text);
  return stale.length > 0;
}

/**
 * The unit `name` would be written as through `services`, or null when this version or machine cannot run it. A unit already on disk keeps its own `PATH` and `GH_CONFIG_DIR` (HEY-179): they are what
 * `atomaut start` was given, and the updater's may be a shell's. The host file's `GH_CONFIG_DIR` still wins over both (`toolEnvironment`), and a unit not on disk takes the updater's environment.
 * @param name the service
 * @param services the machine, whose `env` is the updater's
 */
function wanted(name: (typeof SERVICE_NAMES)[number], services: ServiceDependencies): Unit | null {
  const unit = unitOrNull(name, services);
  if (unit === null || !services.exists(unit.path)) return unit;
  const own = unitEnvironment(unit, services.read);
  return own === null ? unit : unitOrNull(name, { ...services, env: keepingOwn(services.env, own) });
}

/**
 * `env` with the `PATH` and `GH_CONFIG_DIR` the unit carries: its `PATH` when it has one, and its `GH_CONFIG_DIR` or none.
 * @param environment the updater's environment
 * @param own what the unit on disk sets
 */
function keepingOwn(environment: Environment, own: Readonly<Record<string, string>>): Environment {
  return { ...environment, PATH: own.PATH ?? environment.PATH, GH_CONFIG_DIR: own.GH_CONFIG_DIR };
}

function unitOrNull(name: (typeof SERVICE_NAMES)[number], services: ServiceDependencies): Unit | null {
  try {
    return unitFor(name, services);
  } catch (error) {
    if (error instanceof ServiceRefusalError) return null;
    throw error;
  }
}
