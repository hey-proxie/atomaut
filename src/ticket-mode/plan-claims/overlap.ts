// @ts-check
/**
 * This file imports nothing and reads no checkout or home directory, because ticket mode runs on its own.
 */

/**
 * The repository-prefixed paths a plan's `## Paths` section lists, in order, each once. The section is its bullets, up to the next heading, and a
 * bullet is `` - `<repo>:<path>` `` with anything after it. A path may hold a space ({@link isPathText} says when). A line that is no such bullet is nothing. A plan without the section declares none, unless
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
 * when the plan has no paths, so a Region in the ticket is read as it was. A path with a space is left out, since a Region takes none.
 * @param markdown the plan's markdown text
 */
export function pathsAsRegion(markdown: string): string | null {
  const paths = bulletPaths(sectionLines(markdown.split(/\r?\n/), "Paths") ?? []).filter((path) => !/\s/.test(path));
  return paths.length === 0 ? null : `## Region\n\n\`\`\`\n${paths.join("\n")}\n\`\`\`\n\n## Plan paths, end of the Region\n`;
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
 * Whether the text after `<repo>:` in a bullet is a path. Without a space it always is. With one, it must end as a file or a folder does, with no space at either end, no comma-separated list and no command flag, so that a backticked command
 * or note in a step section is not claimed as a file. PURE.
 * @param text what the backticks hold after the repository's name
 */
function isPathText(text: string): boolean {
  if (!/\s/.test(text)) return true;
  return text === text.trim() && /(\.\w+|\/)$/.test(text) && !/,\s|\s-[-\w]/.test(text);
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
