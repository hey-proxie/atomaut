import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
/** Where a start line of ours is shipped from, beside `package.json`. */
const FOLDERS = ["host", ".github/workflows", "plugins/github/host", "plugins/github/wrapper"];
/** `node`, its options, and the file of ours it starts: the path from the repository's root, whatever stands before it. */
const START = /\bnode["']?(?:\s+--?[\w-]+(?:=\S+)?)*\s+["']?(?:[^\s"']*?\/)??((?:src|plugins|scripts|ui|\.github)\/[^\s"']+\.[cm]?[jt]s)\b/g;

/** Every file of ours that a shipped unit, workflow, launcher or package script starts with node, once each. A test file is started by the test runner, which fails on its own when it holds no test. */
export function shippedStarts(): string[] {
  const sources = ["package.json", ...FOLDERS.flatMap((folder) => filesUnder(folder))];
  const starts = sources.flatMap((source) => startedFiles(readFileSync(`${ROOT}/${source}`, "utf8")));
  return [...new Set(starts)].filter((file) => !file.includes(".test."));
}

/**
 * Every file in the folder, at any depth, as paths from the repository's root.
 * @param folder the folder, from the root
 */
function filesUnder(folder: string): string[] {
  const entries = readdirSync(`${ROOT}/${folder}`, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => `${entry.parentPath}/${entry.name}`.slice(ROOT.length).replace(/^\/+/, ""));
}

/**
 * The files of ours the text starts with node, comments left out.
 * @param text a unit, a workflow, a launcher or `package.json`
 */
export function startedFiles(text: string): string[] {
  const lines = text.split("\n").filter((line) => !/^\s*#/.test(line));
  return lines.flatMap((line) => line.matchAll(START).map((start) => start[1]).toArray());
}
