// @ts-check

import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

import type { NewestSession } from "./pool-transcripts.types.ts";

/**
 * The transcript of one Claude session, wherever Claude Code filed it. A session is filed under the project Claude Code resolves for its folder,
 * which for a worktree under an already-known directory is that directory's project, not one named after the worktree. So it is found by the session id herdr reports.
 * @param root the folder that holds Claude Code's project folders
 * @param sessionId the session id herdr reports for the worker
 */
export function findTranscript(root: string, sessionId: string): string | null {
  if (!existsSync(root)) return null;
  for (const project of readdirSync(root)) {
    const file = join(root, project, `${sessionId}.jsonl`);
    if (existsSync(file)) return file;
  }
  return null;
}

/**
 * Claude Code's name for a folder's project: every character but a letter or a digit becomes `-`.
 * @param folder the folder's path
 */
const projectName = (folder: string): string => folder.replaceAll(/[^A-Za-z0-9]/g, "-");

/** The bytes of a transcript read to find the folder its session ran in, which Claude Code records on its first messages. */
const TRANSCRIPT_HEAD_BYTES = 65_536;

/**
 * The id of the newest Claude session that ran in `folder`, or null. A worker starts in its ticket's folder, and Claude Code files its session
 * under that folder's own project.
 * Only that project is read, and a session is taken only when its transcript records `folder`: the newest is the ticket's latest worker.
 * @param root the folder that holds Claude Code's project folders
 * @param folder the ticket folder a worker started in
 */
export function findFolderSession(root: string, folder: string): string | null {
  const directory = join(root, projectName(folder));
  if (!existsSync(directory)) return null;
  const cwd = `"cwd":${JSON.stringify(folder)}`;
  let newest: NewestSession | null = null;
  const sessions = readdirSync(directory).filter((name) => name.endsWith(".jsonl"));
  for (const name of sessions) {
    const at = statSync(join(directory, name)).mtimeMs;
    if (isNewerThan(newest, at) && headOf(join(directory, name)).includes(cwd)) newest = { id: name.slice(0, -".jsonl".length), at };
  }
  return newest?.id ?? null;
}

/**
 * Whether `at` is newer than the newest mtime seen so far: there is none yet, or `at` is past it. PURE.
 * @param newest the newest mtime seen so far, when there is one
 * @param at the mtime just read
 * @returns whether `at` is the newest
 */
function isNewerThan(newest: NewestSession | null, at: number): boolean {
  return newest === null || at > newest.at;
}

function headOf(file: string): string {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(TRANSCRIPT_HEAD_BYTES);
    return buffer.toString("utf8", 0, readSync(fd, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(fd);
  }
}
