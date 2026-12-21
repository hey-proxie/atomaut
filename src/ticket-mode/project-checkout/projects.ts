/**
 * The projects of the host file, as the project-checkout pass and its alert read them (HEY-247): each one's id, its checkout, and the `beforeTick` its declaration holds.
 *
 * READ FROM THE FILES, NOT THROUGH `host-config.ts`: that module resolves the home project as it is imported, and a board that starts must not need one for a pass that has not run. A host file or declaration
 * that cannot be read names no project, and a project whose declaration cannot be read declares no mover: the pass can only move what it can see declared.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DECLARATION_IN_SETTINGS } from "../../lib/settings-root.ts";

/** A project of the host file: its id (or the checkout's path when it has none), its checkout, and the `beforeTick` it declares, or `null`. */
export type ProjectCheckout = Readonly<{ id: string; checkout: string; beforeTick: string | null }>;

/**
 * Each project of the host file at `hostPath`, with the `beforeTick` of the declaration in its settings root.
 * @param hostPath the host file
 * @param read reads a file as text; the real one when absent
 * @returns the projects, none when the host file cannot be read
 */
export function projectsOfHost(hostPath: string, read: (path: string) => string = (path) => readFileSync(path, "utf8")): readonly ProjectCheckout[] {
  const { projects } = JSON.parse(read(hostPath)) as { projects?: unknown };
  if (!Array.isArray(projects)) return [];
  return projects.flatMap((entry: { id?: unknown; checkout?: unknown; settings?: unknown } | null) => {
    const checkout = entry?.checkout;
    if (typeof checkout !== "string" || checkout === "") return [];
    const settings = typeof entry?.settings === "string" ? entry.settings : checkout;
    return [{ id: typeof entry?.id === "string" ? entry.id : checkout, checkout, beforeTick: beforeTickIn(settings, read) }];
  });
}

/**
 * The `beforeTick` of the declaration under a settings root: a non-empty string, else `null` (none declared, or the file cannot be read).
 * @param settings the project's settings root
 * @param read reads a file as text
 */
function beforeTickIn(settings: string, read: (path: string) => string): string | null {
  try {
    const { beforeTick } = JSON.parse(read(join(settings, DECLARATION_IN_SETTINGS))) as { beforeTick?: unknown };
    return typeof beforeTick === "string" && beforeTick.trim() !== "" ? beforeTick.trim() : null;
  } catch {
    return null;
  }
}
