/**
 * This module is pure apart from the one file it is handed.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Scope } from "../events/event-queue.types.ts";
import type { ParsedScopesFile, ScopesFileWrite } from "./tick-scopes.types.ts";

const VERSION = 1;
const NUMBERED = new Set(["pr", "issue"]);
const COMMITTED = new Set(["sha", "merge-group"]);

const isScope = (value: unknown): value is Scope => {
  if (typeof value !== "object" || value === null) return false;
  const { repo, kind, number, sha } = value as Record<string, unknown>;
  if (typeof repo !== "string" || repo === "") return false;
  if (NUMBERED.has(kind as string)) return Number.isSafeInteger(number);
  return COMMITTED.has(kind as string) && typeof sha === "string" && sha !== "";
};

/**
 * The scope with only its own fields, so a caller's extra properties are not stored.
 * @param scope a scope as the tick named it
 */
const plain = (scope: Scope): Scope => ("number" in scope ? { repo: scope.repo, kind: scope.kind, number: scope.number } : { repo: scope.repo, kind: scope.kind, sha: scope.sha });

/**
 * Writes the whole file to a sibling and renames it over, so a reader sees the old scopes or the new ones, never half of either. Throws on a value
 * that is not a scope, and on a disk that refuses the write. A failed write throws rather than logging, because the file left behind would be the
 * previous tick's scopes, which read back fine and are wrong. The gate is a fresh process, so the tick's scopes cross to it on this file.
 * @param given the file and the scopes to write
 * @param given.path where the file goes; its folder is created when it is missing
 * @param given.scopes what `scopesOf` returns for the tick's events, in first-seen order, one per pull request
 */
export function writeTickScopes({ path, scopes }: ScopesFileWrite): void {
  const bad = scopes.find((scope) => !isScope(scope));
  if (bad !== undefined) throw new TypeError(`writeTickScopes: not a scope: ${JSON.stringify(bad)}`);
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.${process.pid}.tmp`;
  writeFileSync(partial, `${JSON.stringify({ version: VERSION, scopes: scopes.map(plain) })}\n`);
  renameSync(partial, path);
}

/**
 * `null` and `[]` are never one value: a reader that turned a missing or half-written file into `[]` would serve the remembered list as current, so a caller that gets `null` reads whole.
 * @param path the file the tick wrote
 * @returns the scopes as written, `[]` for a tick whose events named nothing, and `null` for a missing, unreadable or malformed file. Never throws.
 */
export function readTickScopes(path: string): Scope[] | null {
  try {
    return scopesOfFile(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

function scopesOfFile(parsed: ParsedScopesFile): Scope[] | null {
  if (parsed?.version !== VERSION || !Array.isArray(parsed.scopes) || !parsed.scopes.every(isScope)) return null;
  return (parsed.scopes as Scope[]).map(plain);
}
