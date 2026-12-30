/**
 * An installed unit this host is not shipped is removed by the install (HEY-296). A rule that only stops a unit being WRITTEN leaves the copy already there, which goes on failing. So the install
 * takes it away, and only where BOTH hold: the name is one of the tool's own templates, and a rule of this host says no to it (`templateRefusals`), or the tool ships it no longer (`RETIRED_ENTRIES`). A project's own unit, a name the tool does not
 * ship, a masked unit (a link, which is somebody's decision) and a drop-in folder are left: they stay the findings they were.
 */
import { lstatSync, rmSync } from "node:fs";
import { join } from "node:path";

import { renderedName } from "../../host-config/unit-templates.ts";
import { keepPrevious, textIfThere } from "../keep-previous.ts";
import { INSTALLED_DIR, isUnit, removalRank, RETIRED_ENTRIES, SHIPPED_DIR, shippedUnitNames, startedByEnable, templateRefusals, TOOL_ENTRIES, unitPrefix } from "../shipped-unit-texts-and-declarations.ts";
import type { TemplateRefusal } from "../shipped-unit-texts-and-declarations.types.ts";
import { forgetFailures } from "./forget-failures.ts";
import type { Removal, RemovalDependencies, Unwanted } from "./unit-removal.types.ts";



/**
 * Remove every installed unit of the tool that this host is not shipped, and reload the manager once. `dependencies` places the host and its units. A unit that cannot be removed does not keep the next
 * from being removed; its file stays, so the next install tries again.
 * @param dependencies the host, its units and the seams that change them
 * @returns the units removed
 * @throws one error naming each unit that could not be removed
 */
export function removeUnaskedUnits(dependencies: RemovalDependencies): string[] {
  const { out = (line: string) => { process.stdout.write(line); }, systemctl } = dependencies;
  const outcomes = unwantedUnits(dependencies).map((unwanted) => ({ unit: unwanted.unit, failure: failureToRemove(unwanted, { ...dependencies, out }) }));
  const removed = outcomes.filter(({ failure }) => failure === null).map(({ unit }) => unit);
  if (removed.length > 0) systemctl(["daemon-reload"]);
  const failed = outcomes.map(({ failure }) => failure).filter((failure): failure is string => failure !== null);
  if (failed.length > 0) throw new Error(failed.join("; "));
  return removed;
}

/**
 * The installed units of the tool's own templates that a rule of the host of `dependencies` refuses or that the tool ships no longer, timers and sockets first so that none starts its service again.
 * @param dependencies the host, its units and the seams that read them
 */
function unwantedUnits(dependencies: RemovalDependencies): Unwanted[] {
  const { installedDir: installedDirectory = INSTALLED_DIR, lstat = lstatSync } = dependencies;
  const refusal = templateRefusals(dependencies.shippedDir ?? SHIPPED_DIR, dependencies);
  const whyNot = (template: string): string | null => (RETIRED_ENTRIES.includes(template) ? "the tool no longer ships it" : refusal(template));
  const prefix = unitPrefix(dependencies);
  const shipped = new Set(shippedUnitNames(dependencies));
  const found = [...TOOL_ENTRIES, ...RETIRED_ENTRIES].map((template) => ({ unit: renderedName(template, prefix), template }))
    .filter(({ unit }) => isUnit(unit) && !shipped.has(unit) && isUnitFile(join(installedDirectory, unit), lstat))
    .flatMap(({ unit, template }) => refusedUnit(unit, template, whyNot));
  return found.toSorted((a, b) => removalRank(a.unit) - removalRank(b.unit));
}

/**
 * The unit `unit`, as one `Unwanted` when a rule of the host refuses its template `template`, or none.
 * @param unit the unit's file name
 * @param template the template the unit is rendered from
 * @param whyNot the rule of the host that refuses a template, or `null` when it is shipped
 */
function refusedUnit(unit: string, template: string, whyNot: TemplateRefusal): Unwanted[] {
  const why = whyNot(template);
  return why === null ? [] : [{ unit, why }];
}

/** Whether a regular file is at `path`, as `lstat` answers: not a link (a masked unit), and not nothing. */
function isUnitFile(path: string, lstat: typeof lstatSync): boolean {
  try {
    return lstat(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Remove `unwanted` with the seams of the dependencies, and give the sentence that says why it could not be, or `null`.
 * @param unwanted the unit to remove
 * @param dependencies the seams the removal is made with
 */
function failureToRemove(unwanted: Unwanted, dependencies: Removal): string | null {
  try {
    removeUnit(unwanted, dependencies);
    return null;
  } catch (error) {
    return `COULD NOT REMOVE ${unwanted.unit}: ${String((error as Error)?.message ?? error)}`;
  }
}

/**
 * Stop `unit`, keep its text beside it, delete it, clear what the manager remembers of its failures and say `why`, with the seams of the dependencies. Throws, with the file still there, when it cannot be stopped.
 * @param unwanted the unit to remove, and why
 * @param unwanted.unit the unit's file name
 * @param unwanted.why why it is removed
 * @param dependencies the seams the removal is made with
 */
function removeUnit({ unit, why }: Unwanted, dependencies: Removal): void {
  const { installedDir: installedDirectory = INSTALLED_DIR, systemctl, rm = rmSync, read, readDir, write, out } = dependencies;
  const path = join(installedDirectory, unit);
  systemctl(startedByEnable(unit, unitPrefix(dependencies)) ? ["disable", "--now", unit] : ["stop", unit]);
  keepPrevious(path, { previous: textIfThere(path, read), next: "" }, { read, readDir, write, out: (line) => out(`${line}\n`) });
  rm(path, { force: true });
  forgetFailures(unit, systemctl);
  out(`REMOVED ${unit}: ${why}\n`);
}
