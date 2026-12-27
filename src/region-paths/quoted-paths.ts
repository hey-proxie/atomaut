/**
 * The one spelling of a path that is not a plain token (a space, an accent): the whole path in backticks. PURE, and it imports no module at run time,
 * because ticket mode reads it on a host that names no project (`../ticket-mode/plan-claims/`).
 */
import type { QuotedSection } from "./quoted-paths.types.ts";

/** A whole line: an optional list bullet, `` `<repo>:<path>` ``, and optionally a note in parentheses. The key is required, so a backticked command is not one. */
const QUOTED_LINE = /^\s*(?:[-*+]\s+)?`([a-z0-9][a-z0-9-]*):([^`]+)`(?:\s+\([^()]*\))?\s*$/;

/**
 * Whether the path is one the plain token readers take whole. PURE.
 * @param path a repo-relative path, without its repository key
 */
export const isPlainPath = (path: string): boolean => /^[A-Za-z0-9_./-]+$/.test(path);

/**
 * Takes the quoted entries out of a Region section, inside a fence or outside one. Their lines are removed from the text, so that no plain reader takes
 * part of a quoted path for a path of its own. A plain path is left to those readers. PURE.
 * @param section the text of a Region
 */
export function quotedSection(section: string): QuotedSection {
  const entries = new Set<string>();
  const rest = section.split(/\r\n|\r|\n/).filter((line) => {
    const entry = quotedEntry(line);
    if (entry !== null) entries.add(entry);
    return entry === null;
  });
  return { entries: [...entries], rest: rest.join("\n") };
}

function quotedEntry(line: string): string | null {
  const [, key, path] = QUOTED_LINE.exec(line) ?? [];
  return path !== undefined && isQuotedPath(path) ? `${key}:${path}` : null;
}

function isQuotedPath(path: string): boolean {
  const isLeftToPlainReaders = isPlainPath(path) || !/[/.]/.test(path);
  return !isLeftToPlainReaders && isPathText(path) && isWithinRepository(path);
}

/** A glob, a `.` or `..` segment and a leading `/` (a URL after its scheme) in `path` name no path of the repository. */
function isWithinRepository(path: string): boolean {
  return !path.includes("*") && !path.startsWith("/") && path.split("/").every((segment) => segment !== "." && segment !== "..");
}

/**
 * Whether the text after `<repo>:` is a path. Without a space it always is. With one, it must end as a file or a folder does, with no space at either end, no comma-separated list and no command flag, so that a backticked command
 * or note is not claimed as a file. PURE.
 * @param text what the backticks hold after the repository's name
 */
export function isPathText(text: string): boolean {
  if (!/\s/.test(text)) return true;
  return text === text.trim() && /(\.\w+|\/)$/.test(text) && !/,\s|\s-[-\w]/.test(text);
}
