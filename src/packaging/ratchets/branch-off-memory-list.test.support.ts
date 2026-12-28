/** Test support: a branch off a committed list in a repository held in memory, for the ratchets' unit tests. It starts no program. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { memoryPinGit } from "../../lib/git/pin-git-memory.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { GrowthReads } from "../blocking-calls/blocking-calls-growth-fixture.types.ts";
import type { CommittedList } from "./shrinking-list-fixture.types.ts";

/**
 * `origin/main` holds `file` with `text`, and `changes` is checked out off it: the checkout, what rewrites the list on the branch, and what answers for git.
 * No file is renamed: the cases over this move none.
 * @param committed the list `main` starts with: its path and its text
 * @param committed.file the list's path from the root
 * @param committed.text the list's text on `main`
 */
export function branchOffMemoryList({ file, text }: CommittedList) {
  const directory = temporaryDirectory("shrinking-list-");
  const repository = new MemoryRepository(directory);
  const write = (next: string): void => writeFileSync(join(directory, file), next);
  write(text);
  repository.commit("the list");
  repository.branch("origin/main");
  repository.checkout("main");
  repository.branch("changes");
  const reads: GrowthReads = { pin: memoryPinGit(repository), textAt: (_, ref, path) => repository.files(ref).get(path) ?? null, renamed: () => new Map() };
  return { dir: directory, write, reads };
}
