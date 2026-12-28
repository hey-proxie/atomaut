// @ts-check
/**
 * This file imports one leaf, which imports nothing, and reads no checkout or home directory, because ticket mode runs on its own.
 */
import { isPathText, isPlainPath } from "../../region-paths/quoted-paths.ts";

/**
 * The repository-prefixed paths a plan's `## Paths` section lists, in order, each once. The section is its bullets, up to the next heading, and a
 * bullet is `` - `<repo>:<path>` `` with anything after it. A path may hold a space (`isPathText` says when). A line that is no such bullet is nothing. A plan without the section declares none, unless
 * its `## Region` is a fenced block of prefixed paths (a plan written before the Paths section): then those are read, and a bare one is not.
 * @param markdown the plan's markdown text
 */
export function parsePaths(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const paths = sectionLines(lines, "Paths");
  return paths === null ? fencedRegionPaths(sectionLines(lines, "Region") ?? []) : bulletPaths(paths);
}

/**
 * The plan's `## Paths` as a `## Region` section: a fenced block with one `<repo>:<path>` per line, for `pr:open` to read where it reads a Region. Null
 * when the plan has no paths, so a Region in the ticket is read as it was. A path that is not a plain token is written in backticks.
 * @param markdown the plan's markdown text
 */
export function pathsAsRegion(markdown: string): string | null {
  const paths = bulletPaths(sectionLines(markdown.split(/\r?\n/), "Paths") ?? []);
  return paths.length === 0 ? null : regionOfPaths(paths);
}

/**
 * `paths`, each `<repo>:<path>`, written as a `## Region` section.
 * @param paths the repository-prefixed paths
 */
export function regionOfPaths(paths: readonly string[]): string {
  return `## Region\n\n\`\`\`\n${paths.map(regionLine).join("\n")}\n\`\`\`\n\n## Plan paths, end of the Region\n`;
}

/**
 * One `<repo>:<path>` as a line of the Region: as written when the plain readers take it whole, else in backticks.
 * @param entry the repository's key and the path, joined by the first colon
 */
function regionLine(entry: string): string {
  return isPlainPath(entry.slice(entry.indexOf(":") + 1)) ? entry : `\`${entry}\``;
}

/**
 * The lines under a `## <name>` heading, up to the next heading, or null when the text has no such heading.
 * @param lines the markdown's lines
 * @param name the heading's name, without its `## `
 */
function sectionLines(lines: string[], name: string): string[] | null {
  const start = lines.findIndex((line) => new RegExp(String.raw`^##\s+${name}\s*$`).test(line));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line));
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * The `<repo>:<path>` bullets of a section's lines, each once, in order.
 * @param lines the lines of one section
 */
export function bulletPaths(lines: string[]): string[] {
  const paths: string[] = [];
  for (const line of lines) {
    const match = /^\s*[-*]\s+`([^`:\s]+):([^`]+)`(\s.*)?$/.exec(line);
    if (match !== null && isPathText(match[2])) addOnce(paths, `${match[1]}:${match[2]}`);
  }
  return paths;
}

/**
 * The `<repo>:<path>` lines inside a section's fenced block, each once, in order: a line with no repository prefix names none.
 * @param lines the lines of one section
 */
function fencedRegionPaths(lines: string[]): string[] {
  const paths: string[] = [];
  let isInFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) { isInFence = !isInFence; continue; }
    if (isInFence) noteFenced(paths, line);
  }
  return paths;
}

function noteFenced(paths: string[], line: string): void {
  const match = /^\s*([^\s:`]+):(\S+)\s*$/.exec(line);
  if (match !== null) addOnce(paths, `${match[1]}:${match[2]}`);
}

function addOnce(paths: string[], path: string): void {
  if (!paths.includes(path)) paths.push(path);
}
