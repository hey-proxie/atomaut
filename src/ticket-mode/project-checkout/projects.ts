/**
 * The projects of the host file, as the project-checkout pass and its alert read them (HEY-247): each one's id, its checkout, and the `beforeTick` its declaration holds.
 *
 * READ FROM THE FILES, NOT THROUGH `host-config.ts`: that module resolves the home project as it is imported, and a board that starts must not need one for a pass that has not run. A host file or declaration
 * that cannot be read names no project, and a project whose declaration cannot be read declares no mover: the pass can only move what it can see declared.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DECLARATION_IN_SETTINGS } from "../../lib/state-files/settings-root.ts";
import type { DeclarationContents, FileReader, HostFileContents, HostProjectEntry, ProjectCheckout } from "./projects.types.ts";

/**
 * Each project of the host file at `hostPath`, with the `beforeTick` of the declaration in its settings root.
 * @param hostPath the host file
 * @param read reads a file as text; the real one when absent
 * @returns the projects, none when the host file cannot be read
 */
export function projectsOfHost(hostPath: string, read: FileReader = (path) => readFileSync(path, "utf8")): readonly ProjectCheckout[] {
  const { projects } = JSON.parse(read(hostPath)) as HostFileContents;
  if (!Array.isArray(projects)) return [];
  return (projects as (HostProjectEntry | null)[])
    .map((entry) => projectOf(entry, read))
    .filter((project): project is ProjectCheckout => project !== null);
}

/**
 * The project one entry of the host file names, or `null` when it names no checkout.
 * @param entry the entry, as written
 * @param read reads a file as text
 */
function projectOf(entry: HostProjectEntry | null, read: FileReader): ProjectCheckout | null {
  const checkout = entry?.checkout;
  if (typeof checkout !== "string" || checkout === "") return null;
  const settings = typeof entry?.settings === "string" ? entry.settings : checkout;
  return { id: typeof entry?.id === "string" ? entry.id : checkout, checkout, beforeTick: beforeTickIn(settings, read) };
}

/**
 * The `beforeTick` of the declaration under a settings root: a non-empty string, else `null` (none declared, or the file cannot be read).
 * @param settings the project's settings root
 * @param read reads a file as text
 */
function beforeTickIn(settings: string, read: FileReader): string | null {
  try {
    const { beforeTick } = JSON.parse(read(join(settings, DECLARATION_IN_SETTINGS))) as DeclarationContents;
    return typeof beforeTick === "string" && beforeTick.trim() !== "" ? beforeTick.trim() : null;
  } catch {
    return null;
  }
}
