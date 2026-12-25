/**
 * Test support: `TitlesGit` answered from a `MemoryRepository`, with no program started. `test-titles-cli.e2e.test.ts` runs one list of cases against this and git.
 */
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MemoryRepository } from "../lib/memory-repository.test.support.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import type { TitlesGit, TreeEntry } from "../test-titles/test-titles-cli.ts";

/** Each file's new text, by path; `null` deletes one. */
export type Files = Record<string, string | null>;

/** A repository in memory, its folder, and what answers for git over it. */
export type TitlesRepository = { dir: string; history: MemoryRepository; git: TitlesGit; commit: (files: Files) => void };

/**
 * A repository whose `main` holds `base` and whose branch `change` holds `head` on top of it.
 * @param base the files of `main`
 * @param head what the branch writes and deletes
 */
export function memoryTitles(base: Files, head: Files): TitlesRepository {
  const dir = temporaryDirectory("test-titles-");
  const history = new MemoryRepository(dir);
  const commit = (files: Files): void => commitFiles(history, files);
  commit(base);
  history.branch("change");
  commit(head);
  return { dir, history, git: memoryTitlesGit(history), commit };
}

function commitFiles(history: MemoryRepository, files: Files): void {
  for (const [path, text] of Object.entries(files)) put(join(history.dir, path), text);
  history.commit("change");
}

function put(file: string, text: string | null): void {
  if (text === null) return rmSync(file);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const blobOf = (text: string): string => createHash("sha1").update(text).digest("hex");

/** The stand-in over `history`, every file of which is a plain one. */
export function memoryTitlesGit(history: MemoryRepository): TitlesGit {
  const entriesOf = (rev: string): TreeEntry[] => [...history.files(rev)].map(([path, text]) => ({ mode: "100644", sha: blobOf(text), path }));
  return { mergeBase: (base, head) => history.mergeBase(base, head), filesOf: entriesOf, textsOfBlobs: (shas) => textsOfBlobs(history, shas) };
}

function textsOfBlobs(history: MemoryRepository, shas: readonly string[]): Map<string, string> {
  const held = new Map([...history.commits.values()].flatMap((commit) => [...commit.files.values()]).map((text) => [blobOf(text), text]));
  return new Map(shas.map((sha) => [sha, textOf(held, sha)]));
}

function textOf(held: ReadonlyMap<string, string>, sha: string): string {
  const text = held.get(sha);
  if (text === undefined) throw new Error(`git has no blob ${sha}`);
  return text;
}
