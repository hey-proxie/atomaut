#!/usr/bin/env node
/**
 * COPIED FROM `@hey-proxie/toolchain/lib/local-import-closure` at 0.18.1 (first copied from `packages/guards/src/local-import-closure.ts` at bb8dfa7fb, #2658, child 3g of #69; ADR 0040, decision 4): the tick's own copy.
 * The tick runs `work-gate.ts`, `work-tick.ts` and `wake.ts` before any install, so this file may import only what it imports now.
 * The original ships compiled in the toolchain, so the two are never compared by text.
 * COMPARED IN `src/packaging/bootstrap-copies-match-toolchain.test.ts` (agent-org#715): by exported names and by behaviour, against the toolchain version `package.json` declares. org-health reads that test before it calls this pair compared.
 * CHANGED FROM THE ORIGINAL, 10 NAMED LINES: the two `matchAll` loops' variable `m` is now `match` (A11-528), and `importedNamesFor`'s and `namesFromClause`'s loops, whose bodies now resolve in `moduleFileOf` and read trimmed parts (A11-524). `namesFromClause` also sits below `importedNamesFor`, and `blankedOrNull` below `localImports`, as `clean-code-book/stepdown-order` asks; the `@param`/`@returns` types are dropped, as `jsdoc/no-types` asks. Moved or marked, not changed, and not counted.
 * ==== end of copy header ====
 */
// @ts-check
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { blankComments, isJsxFile } from "./blank-comments.ts";

/**
 * Blanks each comment to spaces of its own length, keeping its newlines, so a line or column in the result still matches the real file; it also blanks a `//` inside a string, which is a known limit.
 * One alternation, not two passes: whichever comment starts first wins, since two passes let a `//` holding `/*` swallow the code up to a later `*` slash.
 * Runs, not characters, are blanked: the output is byte-identical and about six times faster.
 * @param text the source to blank
 */
export function stripComments(text: string): string {
  return text.replaceAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replaceAll(/[^\n]+/g, (run) => " ".repeat(run.length)));
}

/**
 * Comments are blanked first, so a commented-out import is not followed.
 * @param file the module whose local imports are listed
 */
export function localImports(file: string): string[] {
  const source = blankedOrNull(file);
  if (source === null) return [];
  const out: string[] = [];
  for (const match of source.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
    const found = existingCandidate(resolve(dirname(file), match[1]));
    if (found !== null) out.push(found);
  }
  return out;
}

function existingCandidate(raw: string): string | null {
  for (const cand of [raw, `${raw}.ts`, `${raw}.mjs`, `${raw}.js`, join(raw, "index.ts")]) {
    if (existsSync(cand) && !cand.endsWith("/")) return cand;
  }
  return null;
}

/**
 * A file that `blankComments` cannot handle is skipped with a warning, so one file does not stop a walk; only the blanking is caught, so an unreadable file still throws.
 * The text is never returned unblanked, since a closure read through comments follows a commented-out import.
 * @param file the file to read
 */
function blankedOrNull(file: string): string | null {
  const text = readFileSync(file, "utf8");
  try {
    return blankComments(text, { jsx: isJsxFile(file) });
  } catch (error) {
    process.emitWarning(`local-import-closure: skipped ${file}: ${Error.isError(error) ? error.message : String(error)}`, { code: "A11Y_LOCAL_IMPORTS_SKIPPED" });
    return null;
  }
}

/**
 * Used only in a human-facing message, naming the hop a reader would grep for, not just a file path.
 * The clause is bounded to `[^;]*?`, never `[\s\S]*?`, since an unbounded clause backtracks past a bare-specifier statement and absorbs every import between.
 * @param file the module whose local imports are named
 * @param target absolute path, as returned by `localImports`
 */
export function importedNamesFor(file: string, target: string): string[] {
  const source = blankedOrNull(file);
  if (source === null) return [];
  const names: string[] = [];
  for (const match of source.matchAll(/import\s+([^;]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    if (match[2].startsWith(".") && moduleFileOf(file, match[2]) === target) names.push(...namesFromClause(match[1]));
  }
  return names;
}

function moduleFileOf(file: string, specifier: string): string | undefined {
  const raw = resolve(dirname(file), specifier);
  return [raw, `${raw}.ts`, `${raw}.mjs`, `${raw}.js`, join(raw, "index.ts")]
    .find((cand) => existsSync(cand) && !cand.endsWith("/"));
}

/**
 * The bound name(s) an import clause introduces, the text between `import` and `from`.
 * @param clause the import clause
 */
function namesFromClause(clause: string): string[] {
  const names = namesInBraces(clause);
  const beforeBrace = clause.split("{", 1)[0].replace(/,\s*$/, "").trim();
  if (beforeBrace) {
    const nsMatch = /^\*\s+as\s+(\S+)/.exec(beforeBrace);
    names.push(nsMatch ? nsMatch[1] : beforeBrace);
  }
  return names;
}

function namesInBraces(clause: string): string[] {
  const names: string[] = [];
  const braceMatch = /\{([^}]*)\}/.exec(clause);
  const parts = (braceMatch ? braceMatch[1].split(",") : []).map((part) => part.trim()).filter(Boolean);
  for (const trimmed of parts) {
    const asMatch = /\bas\s+(\S+)/.exec(trimmed);
    names.push(asMatch ? asMatch[1] : trimmed.split(/\s+/, 1)[0]);
  }
  return names;
}
