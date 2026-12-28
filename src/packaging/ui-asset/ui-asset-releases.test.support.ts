/**
 * Test support: a history with releases cut on its merges, made with the same steps in git (`ui-asset.e2e.test.ts`, `ui-asset-git.e2e.test.ts`) and in memory (`ui-asset.test.ts`).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryTagGit } from "./ui-asset-git-memory.test.support.ts";
import type { NoReleaseFixture, ReleaseCut, TagActs } from "./ui-asset-releases.test.support.types.ts";

/** A history in git, in `directory`. */
export function gitHistory(directory: string = temporaryDirectory("ui-asset-git-")): History {
  const git = (...arguments_: string[]): string => fixtureGit(directory, ...arguments_).trim();
  git("init", "--quiet", "--initial-branch=main");
  return history(directory, {
    commit: (message) => (git("add", "-A"), git("commit", "--quiet", "-m", message), git("rev-parse", "HEAD")),
    leaveMain: (at) => void git("checkout", "--quiet", "--detach", at),
    backToMain: () => void git("checkout", "--quiet", "main"),
    tag: (name, at) => void git("tag", name, ...(at === undefined ? [] : [at])),
    annotatedTag: (name) => void git("tag", "-a", name, "-m", name),
  });
}

/** The same history in memory, with what answers for git over it. */
export function memoryHistory() {
  const directory = temporaryDirectory("ui-asset-memory-");
  const repository = new MemoryRepository(directory);
  const tags = new Set<string>();
  return { ...history(directory, memoryActs(repository, tags)), asked: memoryTagGit(repository, tags) };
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

/** A repository whose commits each change one file, over `acts`, in the folder `directory`. */
function history(directory: string, acts: TagActs) {
  let commitCount = 0;
  const commit = (label: string): string => {
    commitCount += 1;
    writeFileSync(join(directory, "file.txt"), `${label} ${commitCount}\n`);
    return acts.commit(label);
  };
  return { ...acts, dir: directory, commit };
}

export type History = ReturnType<typeof history>;

/**
 * A merge with tags that are not releases cut on it, and another merge with a release, v7.0.0.
 * @param repository the history they are made in
 */
export function tagsThatAreNoRelease(repository: History): NoReleaseFixture {
  const merge = repository.commit("the merge");
  const other = repository.commit("another merge");
  releaseOnTopOf({ repo: repository, merge: other, tag: "v7.0.0" });
  repository.tag("v1.0.0", merge);
  repository.leaveMain(merge);
  repository.commit("release-shaped");
  for (const name of ["v1.0.1-rc1", "latest", "1.0.2"]) repository.tag(name);
  repository.backToMain();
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
export function releaseOnTopOf({ repo, merge, tag, annotated = false }: ReleaseCut): string {
  repo.leaveMain(merge);
  const release = repo.commit(`release ${tag}`);
  if (annotated) repo.annotatedTag(tag);
  else repo.tag(tag);
  repo.backToMain();
  return release;
}
