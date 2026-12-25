/**
 * Test support: the history a comparison is made over, built once in git (`tool-copy-git.e2e.test.ts`) and once in memory, from the same steps.
 *
 * The mirror holds `old`, then `source` (a merge on main), then the release commit built on top of it and tagged. A checkout of main that went on from `source` is ahead; one still at `old` is behind;
 * a clone of a different history lacks the commit.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRepository } from "../../lib/memory-repository.test.support.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { memoryCopyGit, type CopyRepositories } from "./tool-copy-git-memory.test.support.ts";
import { realCopySeams, type CopySeams } from "./tool-copy.ts";

/** The acts a history is made with, in either world. */
export type HistoryActs = Readonly<{ commit: (message: string) => string; branch: (name: string) => void; tag: (name: string) => void; checkout: (name: string) => void }>;

/** The machine's reads with git answered from `repositories`: paths and `package.json`s are the real ones. */
export const memorySeams = (repositories: CopyRepositories): CopySeams => ({ ...realCopySeams, git: memoryCopyGit(repositories) });

/** The history in memory, with its install and mirror, and checkouts made beside them. */
export function memoryHistory() {
  const { tool, folder } = installAt(join(tmpDir("tool-copy-"), "tool"), "v0.304.1");
  const work = join(tool, "..", "work");
  mkdirSync(work, { recursive: true });
  const repository = new MemoryRepository(work);
  const repositories: CopyRepositories = { at: new Map(), tags: new Set() };
  const built = buildHistory(work, memoryActs(repository, repositories.tags));
  repositories.at.set(join(tool, "repo.git"), repository.cloneTo(join(tool, "repo.git")));
  const checkout = (name: string, at: string): string => checkoutOf(repositories, { from: repository, path: join(tool, "..", name), at });
  return { tool, folder, ...built, checkout, repositories, seams: memorySeams(repositories) };
}

/**
 * Make `old`, `source`, the release tagged `v0.304.1` on top of it, and `ahead` on main.
 * @param work the folder the files are written into
 * @param acts how this world commits, branches, tags and checks out
 */
export function buildHistory(work: string, acts: HistoryActs): { old: string; source: string; ahead: string } {
  const commit = committing(work, acts);
  const old = commit("old", "0.2.0");
  const source = commit("source", "0.2.0");
  acts.branch("release");
  commit("Release v0.304.1", "0.304.1");
  acts.tag("v0.304.1");
  acts.checkout("main");
  return { old, source, ahead: commit("work after the release", "0.2.0") };
}

/** A commit of `message` in `work`, made by `acts`, whose `package.json` says `version`. */
const committing = (work: string, acts: HistoryActs) => (message: string, version: string): string => {
  writeFileSync(join(work, "package.json"), `{"name":"agent-org","version":"${version}"}\n`);
  writeFileSync(join(work, "message"), message);
  return acts.commit(message);
};

/**
 * An install under `tool` whose `current` names `versions/<installed>`; the mirror is wherever `repo.git` is.
 * @param tool the install's folder
 * @param installed the release folder that `current` names, such as `v0.304.1`
 */
export function installAt(tool: string, installed: string): { tool: string; folder: (name: string) => string } {
  const folder = (name: string): string => join(tool, "versions", name);
  for (const name of [installed, "v0.276.0", "v0.310.0"]) mkdirSync(join(folder(name), "src"), { recursive: true });
  symlinkSync(`versions/${installed}`, join(tool, "current"));
  return { tool, folder };
}

function memoryActs(repository: MemoryRepository, tags: Set<string>): HistoryActs {
  return {
    commit: (message) => repository.commit(message),
    branch: (name) => repository.branch(name),
    tag: (name) => (tags.add(name), void repository.refs.set(name, repository.resolve("HEAD"))),
    checkout: (name) => repository.checkout(name),
  };
}

/** A clone of `from` at the folder `path`, detached at `at`, which joins `repositories`. */
function checkoutOf(repositories: CopyRepositories, { from, path, at }: { from: MemoryRepository; path: string; at: string }): string {
  mkdirSync(path, { recursive: true });
  const clone = from.cloneTo(path);
  clone.detach(at);
  repositories.at.set(path, clone);
  return path;
}
