// @ts-check
/**
 * What `origin/main` holds of the board's tracked files, read the way the 08:00 edition reads them: one file, or one directory of JSON files. Every read of a run comes from one fetch, so they all see the same commit.
 */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { git, ROOT } from "../board-data.ts";
import type { DirectoryReading, FetchMemory, FetchState, FileReading } from "./board-origin-main-reads.types.ts";

/**
 * Two `git fetch`es can straddle a push, so two reads of "origin/main" could compare a summary from one commit with a record from another. A failed fetch is remembered as a failure and never retried, since a retry that succeeded would leave one answer inconclusive and the other confident about the same instant.
 */
const fetchMemory: FetchMemory = { state: undefined };

/**
 * The summary as `origin/main` has it, since the edition renders from that copy and not from the working tree.
 * @param day the edition's date
 */
export const summaryOnOriginMain = (day: string): FileReading => fileOnOriginMain(`docs/board/summaries/${day}.md`);

/**
 * One tracked file as `origin/main` has it, the only copy the 08:00 edition sees: `board-report.yml` checks out `main` on a runner, so a working tree or an unmerged branch does not exist for the edition.
 * It fetches first, because a remote-tracking ref is only as fresh as its last fetch. A failed fetch is INCONCLUSIVE rather than absent, since "I could not ask" and "it is not there" demand opposite responses.
 * The summary and the record share this one reader, so the same question is asked the same way.
 * Stderr is captured so a path the ref does not carry prints nothing, and the sandboxed git environment stops an inherited `GIT_DIR` from pointing at another repository. `git show` fails the same way for a missing path and a broken repository.
 * @param relativePath the file's path in the repository
 */
function fileOnOriginMain(relativePath: string): FileReading {
  const ref = `origin/main:${relativePath}`;
  const fetch = fetchOriginMain();
  if (!fetch.ok) return { text: null, asked: false, why: fetch.why };
  const text = readOriginMainRef(ref);
  if (text === null) return { text: null, asked: true, why: `no such path on origin/main (${ref})` };
  return { text, asked: true, why: "read from origin/main" };
}

function readOriginMainRef(ref: string): string | null {
  try {
    return showOnOriginMain(ref);
  } catch (error) {
    void error;
    return null;
  }
}

function showOnOriginMain(ref: string): string {
  return execFileSync("git", ["show", ref],
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
}

function fetchOriginMain(): FetchState {
  if (fetchMemory.state === undefined) fetchMemory.state = attemptFetchOriginMain();
  return fetchMemory.state;
}

function attemptFetchOriginMain(): FetchState {
  try {
    git(["fetch", "origin", "main", "--quiet"]);
    return { ok: true };
  } catch (error) {
    return { ok: false, why: `could not fetch origin/main: ${String(error).slice(0, 120)}` };
  }
}

/**
 * The same question of a directory, which `git show` cannot answer: it prints a tree listing, not content, so an entry whose content moved would go unreported. Listing with `ls-tree -r` and showing each file is the shape that answers the real question.
 * A file present on one side only is the point, not an edge case: an entry recorded locally and never pushed is a real state. An empty listing is absence, since `ls-tree` reports an empty or missing directory with exit 0, and git cannot track an empty directory.
 * @param relativeDirectory the directory's path in the repository
 */
export function directoryOnOriginMain(relativeDirectory: string): DirectoryReading {
  const fetch = fetchOriginMain();
  if (!fetch.ok) return { files: null, asked: false, why: fetch.why };
  const files = filesOnOriginMain(relativeDirectory);
  if (files === null) return { files: null, asked: true, why: `no such directory on origin/main (origin/main:${relativeDirectory})` };
  return { files, asked: true, why: "read from origin/main" };
}

function filesOnOriginMain(relativeDirectory: string): Map<string, string> | null {
  try {
    const files = readJsonFilesOnOriginMain(relativeDirectory);
    return files.size === 0 ? null : files;
  } catch (error) {
    void error;
    return null;
  }
}

function readJsonFilesOnOriginMain(relativeDirectory: string): Map<string, string> {
  const paths = listJsonOnOriginMain(relativeDirectory);
  return new Map(paths.map((relativePath) => [relativePath, showOnOriginMain(`origin/main:${relativePath}`)]));
}

function listJsonOnOriginMain(relativeDirectory: string): string[] {
  const listing = execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "--", relativeDirectory],
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
  return listing.split("\n").map((line) => line.trim()).filter((line) => line.endsWith(".json"));
}
