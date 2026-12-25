/**
 * Test support: a history with releases cut on its merges, made with the same steps in git (`ui-asset.e2e.test.ts`, `ui-asset-git.e2e.test.ts`) and in memory (`ui-asset.test.ts`).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRepository } from "../lib/memory-repository.test.support.ts";
import { fixtureGit } from "../lib/git-fixture.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { memoryTagGit } from "./ui-asset-git-memory.test.support.ts";

/** The acts a history is made with, in either world. */
export type TagActs = Readonly<{
  /** Commit what is in the folder, and answer the commit. */
  commit: (message: string) => string;
  /** Leave `main` as it is and stand at `at`, so the next commit is on no branch that is kept. */
  leaveMain: (at: string) => void;
  backToMain: () => void;
  /** A lightweight tag on `at`, or on the commit checked out. */
  tag: (name: string, at?: string) => void;
  annotatedTag: (name: string) => void;
}>;

/** A history in git, in `dir`. */
export function gitHistory(dir: string = temporaryDirectory("ui-asset-git-")): History {
  const git = (...args: string[]): string => fixtureGit(dir, ...args).trim();
  git("init", "--quiet", "--initial-branch=main");
  return history(dir, {
    commit: (message) => (git("add", "-A"), git("commit", "--quiet", "-m", message), git("rev-parse", "HEAD")),
    leaveMain: (at) => void git("checkout", "--quiet", "--detach", at),
    backToMain: () => void git("checkout", "--quiet", "main"),
    tag: (name, at) => void git("tag", name, ...(at === undefined ? [] : [at])),
    annotatedTag: (name) => void git("tag", "-a", name, "-m", name),
  });
}

/** The same history in memory, with what answers for git over it. */
export function memoryHistory() {
  const dir = temporaryDirectory("ui-asset-memory-");
  const repository = new MemoryRepository(dir);
  const tags = new Set<string>();
  return { ...history(dir, memoryActs(repository, tags)), asked: memoryTagGit(repository, tags) };
}

function memoryActs(repository: MemoryRepository, tags: Set<string>): TagActs {
  const tag = (name: string, at = "HEAD"): void => (tags.add(name), void repository.refs.set(name, repository.resolve(at)));
  return {
    commit: (message) => repository.commit(message),
    leaveMain: (at) => repository.branch(`aside-${repository.commits.size}`, at),
    backToMain: () => repository.checkout("main"),
    tag,
    annotatedTag: tag,
  };
}

/** A repository whose commits each change one file, over `acts`, in the folder `dir`. */
function history(dir: string, acts: TagActs) {
  let commitCount = 0;
  const commit = (label: string): string => {
    commitCount += 1;
    writeFileSync(join(dir, "file.txt"), `${label} ${commitCount}\n`);
    return acts.commit(label);
  };
  return { ...acts, dir, commit };
}

export type History = ReturnType<typeof history>;

/**
 * A merge with tags that are not releases cut on it, and another merge with a release, v7.0.0.
 * @param repo the history they are made in
 */
export function tagsThatAreNoRelease(repo: History): { merge: string; other: string } {
  const merge = repo.commit("the merge");
  const other = repo.commit("another merge");
  releaseOnTopOf({ repo, merge: other, tag: "v7.0.0" });
  repo.tag("v1.0.0", merge);
  repo.leaveMain(merge);
  repo.commit("release-shaped");
  for (const name of ["v1.0.1-rc1", "latest", "1.0.2"]) repo.tag(name);
  repo.backToMain();
  return { merge, other };
}

/**
 * The shape the shared workflow leaves: a merge on main, a release commit on top of it that is on no branch, and the tag on the release commit.
 * @param cut the release to cut
 * @param cut.repo the repository the fixture builds in
 * @param cut.merge the sha of the merge the release is cut on top of
 * @param cut.tag the release tag to put on the release commit
 * @param cut.annotated whether the tag is annotated rather than lightweight
 */
export function releaseOnTopOf({ repo, merge, tag, annotated = false }: { repo: History; merge: string; tag: string; annotated?: boolean }): string {
  repo.leaveMain(merge);
  const release = repo.commit(`release ${tag}`);
  if (annotated) repo.annotatedTag(tag);
  else repo.tag(tag);
  repo.backToMain();
  return release;
}
