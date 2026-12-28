/**
 * The board's copies beside a run's outcome file that the hook reads on each call: the machine's refusals and connectors, the host's programs, the pull requests and the paths a run may write.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import type { DenyRule } from "../settings/index.types.ts";
import { CONNECTORS_FILE, defaultBinDirectory, DENY_FILE, PROTECTED_FILE, protectedPaths, PUBLISH_FILE, REVIEW_FILE } from "../worker-files/worker-files.ts";
import type { ConnectorsRead, FileText, NamedPaths, ProtectedPaths, PublishMark, PullMark, RefusalsRead } from "./ticket-folder-settings.types.ts";

/**
 * The connector tool names a publish run may call, from the board's publish mark beside the outcome file, or null when there is no mark, or
 * none it can read: then the run is no publish run.
 * @param ticketDirectory the run's ticket folder
 */
export function publishConnectors(ticketDirectory: string): RegExp[] | null {
  const file = join(ticketDirectory, PUBLISH_FILE);
  return existsSync(file) ? readPublishConnectors(file) : null;
}

function readPublishConnectors(file: string): RegExp[] | null {
  try {
    const { connectors } = JSON.parse(readFileSync(file, "utf8")) as PublishMark;
    return Array.isArray(connectors) ? connectors.map((pattern) => new RegExp(String(pattern))) : null;
  } catch {
    return null;
  }
}

/**
 * The pull requests a review run may mark ready, from the board's review mark beside the outcome file. None when there is no mark, or none it can read.
 * @param ticketDirectory the run's ticket folder
 */
export function approvedPulls(ticketDirectory: string): string[] {
  const file = join(ticketDirectory, REVIEW_FILE);
  return existsSync(file) ? readApprovedPulls(file) : [];
}

function readApprovedPulls(file: string): string[] {
  try {
    const prs = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return Array.isArray(prs) ? prs.map((pr) => String((pr as PullMark)?.url ?? "")).filter((url) => url !== "") : [];
  } catch {
    return [];
  }
}

/**
 * The host's own programs a worker may not write, from the pool's copy beside the outcome file. Without a readable copy, the default bin directory's two programs are protected
 * all the same, and the note says so. The hook cannot see a test that writes these files, so this is defence in depth: the guarded writer (`writeGhWrapper`) is what keeps a test from writing them.
 * @param ticketDirectory the run's ticket folder
 */
export function protectedFiles(ticketDirectory: string): ProtectedPaths {
  const file = join(ticketDirectory, PROTECTED_FILE);
  const fallback = protectedPaths(defaultBinDirectory(homedir()));
  try {
    return protectedFromCopy(JSON.parse(readFileSync(file, "utf8")) as unknown, file, fallback);
  } catch (error) {
    return unreadProtected(error, file, fallback);
  }
}

function protectedFromCopy(paths: unknown, file: string, fallback: string[]): ProtectedPaths {
  if (Array.isArray(paths) && paths.every((path) => typeof path === "string")) return namedPaths(paths);
  return { ...namedPaths(fallback), note: `ticket:hook: ${file} is not a list of paths, so the default bin directory's programs are protected.` };
}

function unreadProtected(error: unknown, file: string, fallback: string[]): ProtectedPaths {
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { ...namedPaths(fallback), note: `ticket:hook: ${file} is missing, so the default bin directory's programs are protected.` };
  return { ...namedPaths(fallback), note: `ticket:hook: could not read ${file}, so the default bin directory's programs are protected.` };
}

function namedPaths(paths: string[]): NamedPaths {
  return { paths: paths.map((path) => resolveWritePath(path)) };
}
/**
 * The file a write tool names, resolved as the disk resolves it: `~` expanded and the directory's symbolic links followed, so a link into the bin directory is that file.
 * @param path the path the write tool names
 * @param real resolves the real path of a directory
 */
export function resolveWritePath(path: string, real: FileText = realpathSync): string {
  const expanded = path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
  const full = resolve(expanded);
  try {
    return join(real(dirname(full)), basename(full));
  } catch {
    return full;
  }
}

/**
 * The connector tool names this machine allows, from the copy of `tickets.connectors` beside the outcome file. None when there is no copy, so
 * every connector is refused. A copy it cannot read is reported and allows none. A connector is refused unless `tickets.connectors` names it: a machine whose tickets live in Linear names
 * Linear's reads, so its worker can read a ticket's parent and blockers there.
 * @param ticketDirectory the run's ticket folder
 * @param read reads the text of the connectors' copy at a path
 */
export function machineConnectors(ticketDirectory: string, read: FileText = (p) => readFileSync(p, "utf8")): ConnectorsRead {
  const file = join(ticketDirectory, CONNECTORS_FILE);
  try {
    return { connectors: (JSON.parse(read(file)) as string[]).map((pattern) => new RegExp(pattern)) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { connectors: [] };
    return { connectors: [], note: `ticket:hook: could not read ${file}, so every connector is refused.` };
  }
}

/**
 * This machine's refusals, from the copy of `tickets.deny` beside the outcome file. None when there is no copy. A copy it cannot read is
 * reported and skipped, so the built-in refusals still apply.
 * @param ticketDirectory the run's ticket folder
 * @param read reads the text of the refusals' copy at a path
 */
export function machineRefusals(ticketDirectory: string, read: FileText = (p) => readFileSync(p, "utf8")): RefusalsRead {
  const file = join(ticketDirectory, DENY_FILE);
  try {
    const rules = JSON.parse(read(file)) as DenyRule[];
    return { refusals: rules.map(({ pattern, reason, readsCalls }) => ({ pattern: new RegExp(pattern), why: reason, ...(readsCalls && { readsCalls }) })) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { refusals: [] };
    return { refusals: [], note: `ticket:hook: could not read ${file}, so only the built-in refusals apply.` };
  }
}

