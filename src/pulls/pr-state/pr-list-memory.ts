/**
 * This module is pure apart from the one file it is handed and the view it is injected with. The clock is an argument, never read here.
 */
import { readFileSync } from "node:fs";

import { attempt } from "../../lib/attempt.ts";
import type { FileRead, HeldMemory,PrEntry, PrListRead, PrListRequest, UnreadableFile } from "./pr-list-memory.types.ts";
export type { PrEntry, PrListRead } from "./pr-list-memory.types.ts";

/** Held test files import these two types from this module; they stay here until those files are rewritten. */

const VERSION = 1;

const isEntry = (value: unknown): value is PrEntry => typeof value === "object" && value !== null && !Array.isArray(value) && Number.isSafeInteger((value as PrEntry).number);

/**
 * `repo`'s remembered list and when it was read whole, or the reason there is none: `missing` (no file, or no entry for `repo`), `unreadable`
 * (not JSON, the wrong shape, an instant in the future that says nothing about its age) and `too-old` (read whole more than `maxAgeMs` before
 * `nowMs`; exactly `maxAgeMs` is still young). A damaged file is damaged for every repository in it. Never throws.
 *
 * @param given the file, the repository, the instant now and the oldest a whole read may be
 * @param given.path the memory file to read
 * @param given.repo the repository whose list is wanted
 * @param given.nowMs the instant now, which the caller supplies
 * @param given.maxAgeMs how old a whole read may be before it is too old to patch
 */
export function readPrList({ path, repo, nowMs, maxAgeMs }: PrListRequest): PrListRead {
  const file = readFile(path);
  if (file.error !== undefined) return { ok: false, ...file.error };
  const memory = Object.hasOwn(file.repos, repo) ? file.repos[repo] : undefined;
  if (memory === undefined) return { ok: false, reason: "missing", detail: `no list remembered for ${repo}` };
  const age = nowMs - memory.readAtMs;
  if (age < 0) return { ok: false, reason: "unreadable", detail: `read at ${memory.readAtMs}, after now (${nowMs}): its age is not known` };
  if (age > maxAgeMs) return { ok: false, reason: "too-old", detail: `read whole ${age} ms ago, more than ${maxAgeMs}` };
  return { ok: true, readAtMs: memory.readAtMs, prs: memory.prs };
}

/**
 * The file's repositories, or why there are none. An unreadable file is never an empty list: an empty list would tell the next tick there are no open pull requests.
 *
 * @param path the memory file to read
 */
function readFile(path: string): FileRead {
  const text = attempt(() => readFileSync(path, "utf8"));
  if (!text.ok) return { error: unreadableFileOf(text.error) };
  return storedOfText(text.value);
}

function storedOfText(text: string): FileRead {
  const parsed = attempt(() => JSON.parse(text));
  if (!parsed.ok) return { error: { reason: "unreadable", detail: `not JSON: ${(parsed.error as Error).message}` } };
  const repos = parsed.value?.repos;
  if (parsed.value?.version !== VERSION || !isRepositoryMap(repos)) return { error: { reason: "unreadable", detail: `not a version ${VERSION} pr-list memory` } };
  const malformed = Object.entries(repos).find(([, memory]) => isMalformedMemory(memory));
  if (malformed !== undefined) return { error: { reason: "unreadable", detail: `malformed memory for ${malformed[0]}` } };
  return { repos };
}

/**
 * Whether one repository's memory is not a list read whole: an instant that is not finite, a `prs` that is not a list, or an entry that is not one.
 * @param memory the memory as the file holds it
 * @returns whether the memory is malformed
 */
function isMalformedMemory(memory: unknown): boolean {
  return !isHeld(memory) || !Number.isFinite(memory.readAtMs) || !Array.isArray(memory.prs) || !memory.prs.every(isEntry);
}

const isHeld = (memory: unknown): memory is HeldMemory => typeof memory === "object" && memory !== null;

function isRepositoryMap(repos: unknown): boolean {
  return typeof repos === "object" && repos !== null && !Array.isArray(repos);
}

function unreadableFileOf(error: unknown): UnreadableFile {
  const code = (error as NodeJS.ErrnoException).code;
  return { reason: code === "ENOENT" ? "missing" : "unreadable", detail: code === "ENOENT" ? "no memory file" : `cannot read: ${(error as Error).message}` };
}
