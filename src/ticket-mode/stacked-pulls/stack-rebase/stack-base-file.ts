// @ts-check
/** A ticket's `stack-base.json`: the repository, branch and commit its worktree was made from. */

import { mkdirSync, writeFileSync } from "node:fs";
import { access,readFile } from "node:fs/promises";
import { dirname,join } from "node:path";

import type { TicketSettings } from "../../settings/index.types.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { StackBaseFile } from "../stack-rebase.types.ts";
import type { ClearRun } from "./stack-base-file.types.ts";

/** The file `ticket:worktree --from` writes beside a ticket's files: the repository, branch and commit its worktree was made from. */
export const STACK_BASE_FILE = "stack-base.json";

/**
 * The path of a ticket's `stack-base.json`, beside its brief.
 * @param settings the ticket settings
 * @param key the ticket's key
 */
export const stackBaseFile = (settings: TicketSettings, key: string): string => join(ticketDirectory(settings, key), STACK_BASE_FILE);

/**
 * Run `clear`, which removes the record at `path`, and write the record back when it still describes a worktree under `folder`: that tree is still built on the base (HEY-567).
 * @param path the `stack-base.json` to keep
 * @param folder the folder that holds the ticket's worktrees
 * @param clear removes the earlier round's files
 */
export async function keepingStackBase(path: string, folder: string, clear: ClearRun): Promise<void> {
  const record = await readStackBase(path);
  clear();
  if (record !== null && await isPresent(join(folder, record.repo))) writeStackBase(path, record);
}

/**
 * Read a ticket's `stack-base.json`, or null when there is none or it is not the record `writeStackBase` writes.
 * @param path the file to read
 */
export async function readStackBase(path: string): Promise<StackBaseFile | null> {
  try {
    const { repo, branch, sha } = (JSON.parse(await readFile(path, "utf8")) ?? {}) as Record<string, unknown>;
    return typeof repo === "string" && typeof branch === "string" && typeof sha === "string" ? { repo, branch, sha } : null;
  } catch {
    return null;
  }
}

/**
 * Write a ticket's `stack-base.json`, creating its folder.
 * @param path the file to write
 * @param base the record to write
 */
export function writeStackBase(path: string, base: StackBaseFile): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(base)}\n`);
}

const isPresent = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};
