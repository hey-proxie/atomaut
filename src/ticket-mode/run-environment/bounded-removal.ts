// @ts-check
import { opendirSync, rmdirSync, unlinkSync, type Dirent } from "node:fs";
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
export function isRemovedWithin(directory: string, guard: Guard, budget: Budget): boolean {
  if (!isEmptyWithin({ directory, guard, budget })) return false;
  rmdirSync(guard(directory));
  budget.spend();
  return true;
}

function isEmptyWithin({ directory, guard, budget }: RemovalScope): boolean {
  for (;;) {
    const step = removeBatch({ directory, guard, budget });
    if (step !== "removed") return step === "empty";
  }
}

function removeBatch({ directory, guard, budget }: RemovalScope): "empty" | "removed" | "stopped" {
  if (budget.left === 0) return "stopped";
  const batch = takeEntries(guard(directory), budget.left);
  if (batch.length === 0) return "empty";
  const isRemoved = batch.every((entry) => isEntrySpent({ directory, entry, guard, budget }));
  return isRemoved ? "removed" : "stopped";
}

function isEntrySpent({ directory, entry, guard, budget }: EntryRemoval): boolean {
  if (budget.left === 0) return false;
  const path = join(directory, entry.name);
  if (entry.isDirectory()) {
    isRemovedWithin(path, guard, budget);
  } else {
    unlinkSync(guard(path));
    budget.spend();
  }
  return true;
}

/** At most `limit` entries of `directory`, read from a directory stream that is closed again, so a directory of any size costs a batch. */
function takeEntries(directory: string, limit: number): Dirent[] {
  const stream = opendirSync(directory);
  try {
    return drainStream(stream, limit);
  } finally {
    stream.closeSync();
  }
}

function drainStream(stream: ReturnType<typeof opendirSync>, limit: number): Dirent[] {
  const taken: Dirent[] = [];
  while (taken.length < limit) {
    if (!isNextEntryPushed(stream, taken)) break;
  }
  return taken;
}

function isNextEntryPushed(stream: ReturnType<typeof opendirSync>, taken: Dirent[]): boolean {
  const entry = stream.readSync();
  if (entry === null) return false;
  taken.push(entry);
  return true;
}
