/**
 * An installed unit this host is not shipped is removed by the install (HEY-296). A rule that only stops a unit being WRITTEN leaves the copy already there, which goes on failing. So the install
 * takes it away, and only where BOTH hold: the name is one of the tool's own templates, and a rule of this host says no to it (`templateRefusals`). A project's own unit, a name the tool does not
 * ship, a masked unit (a link, which is somebody's decision) and a drop-in folder are left: they stay the findings they were.
 */
import { lstatSync, rmSync } from "node:fs";
import { join } from "node:path";
import { renderedName } from "../host-config.ts";
import { keepPrevious, textIfThere, type KeepDeps } from "./keep-previous.ts";
import { INSTALLED_DIR, SHIPPED_DIR, TOOL_ENTRIES, isUnit, shippedUnitNames, startedByEnable, templateRefusals, unitPrefix, type ShippedDeps } from "./shipped-unit-texts-and-declarations.ts";

/** What the removal is given: the host, the installed directory, and the seams that read it, change it and change the manager. */
export type RemovalDeps = ShippedDeps & Pick<KeepDeps, "write"> & {
  installedDir?: string;
  systemctl: (args: string[]) => string;
  rm?: typeof rmSync;
  lstat?: typeof lstatSync;
  out?: (line: string) => void;
};

type Unwanted = Readonly<{ unit: string; why: string }>;
type Removal = RemovalDeps & { out: (line: string) => void };

/**
 * Remove every installed unit of the tool that this host is not shipped, and reload the manager once. `deps` places the host and its units. A unit that cannot be removed does not keep the next
 * from being removed; its file stays, so the next install tries again.
 * @returns the units removed
 * @throws one error naming each unit that could not be removed
 */
export function removeUnaskedUnits(deps: RemovalDeps): string[] {
  const { out = (line: string) => { process.stdout.write(line); }, systemctl } = deps;
  const outcomes = unwantedUnits(deps).map((unwanted) => ({ unit: unwanted.unit, failure: failureToRemove(unwanted, { ...deps, out }) }));
  const removed = outcomes.filter(({ failure }) => failure === null).map(({ unit }) => unit);
  if (removed.length > 0) systemctl(["daemon-reload"]);
  const failed = outcomes.flatMap(({ failure }) => failure ?? []);
  if (failed.length > 0) throw new Error(failed.join("; "));
  return removed;
}

/** The installed units of the tool's own templates that a rule of the host of `deps` refuses, timers first so that none starts its service again. */
function unwantedUnits(deps: RemovalDeps): Unwanted[] {
  const { installedDir = INSTALLED_DIR, lstat = lstatSync } = deps;
  const whyNot = templateRefusals(deps.shippedDir ?? SHIPPED_DIR, deps);
  const prefix = unitPrefix(deps);
  const shipped = new Set(shippedUnitNames(deps));
  return TOOL_ENTRIES.flatMap((template) => {
    const unit = renderedName(template, prefix);
    if (!isUnit(unit) || shipped.has(unit) || !isUnitFile(join(installedDir, unit), lstat)) return [];
    const why = whyNot(template);
    return why === null ? [] : [{ unit, why }];
  }).sort((a, b) => Number(b.unit.endsWith(".timer")) - Number(a.unit.endsWith(".timer")));
}

/** Whether a regular file is at `path`, as `lstat` answers: not a link (a masked unit), and not nothing. */
function isUnitFile(path: string, lstat: typeof lstatSync): boolean {
  try {
    return lstat(path).isFile();
  } catch {
    return false;
  }
}

/** Remove `unwanted` with the seams of `deps`, and give the sentence that says why it could not be, or `null`. */
function failureToRemove(unwanted: Unwanted, deps: Removal): string | null {
  try {
    removeUnit(unwanted, deps);
    return null;
  } catch (error) {
    return `COULD NOT REMOVE ${unwanted.unit}: ${String((error as Error)?.message ?? error)}`;
  }
}

/** Stop `unit`, keep its text beside it, delete it, clear what the manager remembers of its failures and say `why`, with the seams of `deps`. Throws, with the file still there, when it cannot be stopped. */
function removeUnit({ unit, why }: Unwanted, deps: Removal): void {
  const { installedDir = INSTALLED_DIR, systemctl, rm = rmSync, read, readDir, write, out } = deps;
  const path = join(installedDir, unit);
  systemctl(startedByEnable(unit, unitPrefix(deps)) ? ["disable", "--now", unit] : ["stop", unit]);
  keepPrevious(path, { previous: textIfThere(path, read), next: "" }, { read, readDir, write, out: (line) => out(`${line}\n`) });
  rm(path, { force: true });
  forgetFailures(unit, systemctl);
  out(`REMOVED ${unit}: ${why}\n`);
}

/** `reset-failed` for `unit`, through `systemctl`. A unit that has not failed may no longer be loaded, and there is then nothing to clear. */
function forgetFailures(unit: string, systemctl: (args: string[]) => string): void {
  try {
    systemctl(["reset-failed", unit]);
  } catch {
    return;
  }
}
