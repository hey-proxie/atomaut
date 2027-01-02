/** The checks of reading a repository: its archive state (contract 5.23), and a path of it (contract 4.5): missing, a file and a directory. */

import type { RepositoryPathEntry } from "../../../contracts/code-host-repository-path.types.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { ReadsRepositoryPath, RepositoryPathAddress } from "../optional-operation-checks.types.ts";
import { withFeature } from "../probe-guards.ts";

/** A path no repository holds (contract 4.5). */
const MISSING_PATH = "no-such-path-a11-505/none.md";

export const REPOSITORY_PATH_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readArchiveState answers null for a repository it cannot read, never 'not archived'": withFeature("readArchiveState", "the code host has no readArchiveState, which is optional (contract 5.23)", async ({ host, probe }) => {
    expect((await host.readArchiveState(`${probe.repository}-a11-no-such`)) === null, "readArchiveState must answer null for a repository it cannot read");
  }),
  "readRepoPath answers missing for a path the host has none of, a file's text, and a directory's entries": withFeature("readRepoPath", "the code host has no readRepoPath, which is optional (contract 4.5)", async ({ host, probe }) => {
    await expectRepositoryMissing(host, probe.repository);
    if (probe.repoFile !== undefined) await expectRepositoryFile(host, probe.repoFile);
    if (probe.repoDirectory !== undefined) await expectRepositoryDirectory(host, probe.repoDirectory);
  }),
};

/** That `host` answers `missing`, never null, for a path `repository` has none of (contract 4.5): null is "could not ask". */
async function expectRepositoryMissing(host: ReadsRepositoryPath, repository: string): Promise<void> {
  const missing = await host.readRepoPath(repository, MISSING_PATH);
  expect(missing?.kind === "missing" && missing.repository === repository && missing.path === MISSING_PATH && missing.ref === null,
    `readRepoPath(${repository}, ${MISSING_PATH}) must answer { kind: "missing", repository, path, ref: null } for a path the host has none of: null is "could not ask"`);
}

/** That `host` reads the text file `at` names at the default branch, with its blob and size (contract 4.5). */
async function expectRepositoryFile(host: ReadsRepositoryPath, at: RepositoryPathAddress): Promise<void> {
  const file = await host.readRepoPath(at.repository, at.path);
  const isFile = file?.kind === "file" && isString(file.text) && isString(file.sha) && Number.isSafeInteger(file.size);
  expect(isFile && file.path === at.path && file.ref === null, `readRepoPath(${at.repository}, ${at.path}) must read { kind: "file", repository, path, ref: null, sha, size, text }`);
}

/** That `host` lists the directory `at` names at the default branch, with at least one entry, its directories first (contract 4.5). */
async function expectRepositoryDirectory(host: ReadsRepositoryPath, at: RepositoryPathAddress): Promise<void> {
  const listing = await host.readRepoPath(at.repository, at.path);
  const entries = listing?.kind === "directory" ? listing.entries : [];
  expect(entries.length > 0 && entries.every(isRepositoryEntry), `readRepoPath(${at.repository}, ${JSON.stringify(at.path)}) must read { kind: "directory", entries: [{ name, path, type, size }] }, with at least one entry`);
  const firstOther = entries.findIndex((entry) => entry.type !== "dir");
  expect(firstOther === -1 || entries.slice(firstOther).every((entry) => entry.type !== "dir"), "a directory's entries list its directories first");
}

/** Whether `entry` is a directory entry as contract 4.5 shapes it. PURE. */
function isRepositoryEntry(entry: RepositoryPathEntry): boolean {
  return isString(entry.name) && isString(entry.path) && ["file", "dir", "symlink", "submodule"].includes(entry.type) && Number.isSafeInteger(entry.size);
}
