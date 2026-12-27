/**
 * The dashboard files on disk. Grafana reads every `*.json` under its folder by itself, so a file is written under another name and moved into place, and the mounted folder is never replaced.
 * @module
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The text of every `*.json` file under `folder`, at any depth, by its path from `folder`, in the order of those paths. Empty when there is no folder.
 * @param folder the folder that is read
 */
export function dashboardsIn(folder: string): Map<string, string> {
  if (!existsSync(folder)) return new Map();
  const paths = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((path) => isDashboard(folder, path)).toSorted((a, b) => a.localeCompare(b, "en"));
  return new Map(paths.map((path) => [path, readFileSync(join(folder, path), "utf8")]));
}

/** Whether `path` under `folder` is a dashboard: a repository's folder may end in `.json` too. */
function isDashboard(folder: string, path: string): boolean {
  return path.endsWith(".json") && statSync(join(folder, path)).isFile();
}

/**
 * The lines of the file at `path`, none when there is no file.
 * @param path the file
 */
export function linesIn(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
}

/**
 * Puts `text` at `path`, whole: Grafana never reads half a file.
 * @param path where the dashboard goes
 * @param text what it holds
 */
export function putDashboard(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const beside = `${path}.new`;
  writeFileSync(beside, text);
  renameSync(beside, path);
}

/**
 * Removes the dashboard at `path`.
 * @param path the file
 */
export function removeDashboard(path: string): void {
  rmSync(path, { force: true });
}

/**
 * Removes each empty folder under `folder`, so that a repository no longer named leaves none behind.
 * @param folder the folder whose subfolders are pruned
 */
export function pruneEmptyFolders(folder: string): void {
  if (!existsSync(folder)) return;
  const inside = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  for (const { name } of inside) pruneFolder(join(folder, name));
}

function pruneFolder(folder: string): void {
  pruneEmptyFolders(folder);
  if (readdirSync(folder).length === 0) rmdirSync(folder);
}
