/**
 * A scratch project for the row-file tests: a throwaway folder with the files a test names, where git's questions are answered from those files.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { answeringProgramsSync } from "../../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { trackedTopLevelDirectories } from "../../../specs/region-paths.ts";
import type { ProjectAssertion, RunBody } from "../row-file-fixture.types.ts";

/** Reads the folders the project checkout tracks before a scratch project's stand-in is in place, which answers only for itself while the tool asks for these too. */
function rememberCheckoutFolders(): void {
  trackedTopLevelDirectories();
}
rememberCheckoutFolders();

/**
 * Declares a test that runs `assertInProject` inside a scratch project built from `files`.
 * @param name the test's title
 * @param files the paths and contents of the scratch project
 * @param assertInProject the assertions to run inside that project
 */
export function testInProject(name: string, files: Record<string, string>, assertInProject: ProjectAssertion): void {
  test(name, () => inScratchProject(files, () => assertInProject()));
}

/**
 * Runs `body` inside a throwaway folder holding `files`, with the working directory moved into it. git's one question there, which files are tracked under a path, is answered from those files, so no program starts.
 * The tests read the working directory the way the tool does, so the files they name must be in the folder, not in the tool's own checkout.
 * @param files the project's paths mapped to their contents
 * @param body the code to run inside that folder
 */
export function inScratchProject<T>(files: Record<string, string>, body: RunBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "row-file-scratch-"));
  try {
    writeScratchFiles(directory, files);
    return answeringProgramsSync(listingOf(Object.keys(files)), () => runInDirectory(directory, body));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Answers the two questions git is asked there, and no other program: `ls-files -- <prefix>` with the files of `tracked` at or under the prefix, and `ls-tree`, the read of the project checkout's root files, as git does where there is no repository.
 * `row-file-fixture.e2e.test.ts` holds that the first answer is real git's.
 * @param tracked the paths the scratch project holds
 */
const listingOf = (tracked: string[]): StandIn => ({ file, args }) => {
  if (file !== "git") return undefined;
  if (args[0] === "ls-tree") return { status: NOT_A_REPOSITORY_STATUS };
  return args[0] === "ls-files" && args[1] === "--" ? { stdout: listedUnder(tracked, args[2] ?? "") } : undefined;
};

/** What `git ls-files -- <prefix>` prints for a repository tracking `tracked`: the file named `prefix`, or the files under that folder. A run of slashes is one, as git reads it. */
export function listedUnder(tracked: string[], prefix: string): string {
  const asked = prefix.replaceAll(/\/{2,}/g, "/");
  const folder = asked.endsWith("/") ? asked : `${asked}/`;
  return tracked.filter((path) => path === asked || path.startsWith(folder)).map((path) => `${path}\n`).join("");
}

/** The status git ends with where the directory is in no repository. */
const NOT_A_REPOSITORY_STATUS = 128;

/**
 * Writes `files` under `dir`, creating the folders they sit in.
 * @param directory the directory the files go under
 * @param files the paths and contents to write
 */
function writeScratchFiles(directory: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, file)), { recursive: true });
    writeFileSync(join(directory, file), text);
  }
}

/**
 * Runs `body` with the working directory moved to `dir`, and moved back afterwards.
 * @param directory the directory to run in
 * @param body the code to run there
 */
function runInDirectory<T>(directory: string, body: RunBody<T>): T {
  const before = process.cwd();
  try { process.chdir(directory); return body(); } finally { process.chdir(before); }
}
