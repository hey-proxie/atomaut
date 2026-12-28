// @ts-check
import type { Dir, Dirent } from "node:fs";
import { opendir, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";

import type { EntryRemoval, Guard, RemovalScope } from "./bounded-removal.types.ts";

/** Entries left to remove in this pass: spent one per `unlink` or `rmdir`. */
export class Budget {
  #left: number;

  constructor(left: number) {
    this.#left = left;
  }

  /** How many entries this pass may still remove. */
  get left(): number {
    return this.#left;
  }

  /** Count one `unlink` or `rmdir` against the pass. */
  spend(): void {
    this.#left -= 1;
  }
}

/**
 * Remove `directory` one entry per call until `budget` is spent. True when `directory` itself is gone. Every path passes `guard`.
 * Nothing removes a tree with one recursive rm, and nothing lists a directory whole: a large directory once stalled the kernel's readdir.
 * A tree that does not fit in the budget is stopped at a leaf and finished by a later pass.
 * @param directory the directory to empty and then remove
 * @param guard checks and resolves each path before it is removed
 * @param budget the entries this pass may still remove
 */
export async function isRemovedWithin(directory: string, guard: Guard, budget: Budget): Promise<boolean> {
  if (!(await isEmptyWithin({ directory, guard, budget }))) return false;
  await rmdir(guard(directory));
  budget.spend();
  return true;
}

async function isEmptyWithin({ directory, guard, budget }: RemovalScope): Promise<boolean> {
  for (;;) {
    const step = await removeBatch({ directory, guard, budget });
    if (step !== "removed") return step === "empty";
  }
}

async function removeBatch({ directory, guard, budget }: RemovalScope): Promise<"empty" | "removed" | "stopped"> {
  if (budget.left === 0) return "stopped";
  const batch = await takeEntries(guard(directory), budget.left);
  if (batch.length === 0) return "empty";
  for (const entry of batch) {
    if (!(await isEntrySpent({ directory, entry, guard, budget }))) return "stopped";
  }
  return "removed";
}

async function isEntrySpent({ directory, entry, guard, budget }: EntryRemoval): Promise<boolean> {
  if (budget.left === 0) return false;
  const path = join(directory, entry.name);
  if (entry.isDirectory()) {
    await isRemovedWithin(path, guard, budget);
  } else {
    await unlink(guard(path));
    budget.spend();
  }
  return true;
}

/** At most `limit` entries of `directory`, read from a directory stream that is closed again, so a directory of any size costs a batch. */
async function takeEntries(directory: string, limit: number): Promise<Dirent[]> {
  await using stream = await opendir(directory);
  return await drainStream(stream, limit);
}

async function drainStream(stream: Dir, limit: number): Promise<Dirent[]> {
  const taken: Dirent[] = [];
  while (taken.length < limit) {
    if (!(await isNextEntryPushed(stream, taken))) break;
  }
  return taken;
}

async function isNextEntryPushed(stream: Dir, taken: Dirent[]): Promise<boolean> {
  const entry = await stream.read();
  if (entry === null) return false;
  taken.push(entry);
  return true;
}
