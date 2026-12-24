// @ts-check
import { opendirSync, rmdirSync, unlinkSync, type Dirent } from "node:fs";
import { join } from "node:path";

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

/** Answers the path when removing it is allowed, and throws when it is not: every removal passes through one (`requirePrivate` for a run's directory, a root's own check for another). */
export type Guard = (path: string) => string;

/**
 * Remove `dir` one entry per call until `budget` is spent. True when `dir` itself is gone. Every path passes `guard`.
 * Nothing removes a tree with one recursive rm, and nothing lists a directory whole: a large directory once stalled the kernel's readdir.
 * A tree that does not fit in the budget is stopped at a leaf and finished by a later pass.
 * @param dir the directory to empty and then remove
 * @param guard checks and resolves each path before it is removed
 * @param budget the entries this pass may still remove
 */
export function removeWithin(dir: string, guard: Guard, budget: Budget): boolean {
  if (!emptyWithin({ dir, guard, budget })) return false;
  rmdirSync(guard(dir));
  budget.spend();
  return true;
}

function emptyWithin({ dir, guard, budget }: { dir: string; guard: Guard; budget: Budget; }): boolean {
  for (;;) {
    const step = removeBatch({ dir, guard, budget });
    if (step !== "removed") return step === "empty";
  }
}

function removeBatch({ dir, guard, budget }: { dir: string; guard: Guard; budget: Budget; }): "empty" | "removed" | "stopped" {
  if (budget.left === 0) return "stopped";
  const batch = takeEntries(guard(dir), budget.left);
  if (batch.length === 0) return "empty";
  const removed = batch.every((entry) => spendEntry({ dir, entry, guard, budget }));
  return removed ? "removed" : "stopped";
}

function spendEntry({ dir, entry, guard, budget }: { dir: string; entry: Dirent; guard: Guard; budget: Budget; }): boolean {
  if (budget.left === 0) return false;
  const path = join(dir, entry.name);
  if (entry.isDirectory()) {
    removeWithin(path, guard, budget);
  } else {
    unlinkSync(guard(path));
    budget.spend();
  }
  return true;
}

/** At most `limit` entries of `dir`, read from a directory stream that is closed again, so a directory of any size costs a batch. */
function takeEntries(dir: string, limit: number): Dirent[] {
  const stream = opendirSync(dir);
  try {
    return drainStream(stream, limit);
  } finally {
    stream.closeSync();
  }
}

function drainStream(stream: ReturnType<typeof opendirSync>, limit: number): Dirent[] {
  const taken: Dirent[] = [];
  while (taken.length < limit) {
    if (!pushNextEntry(stream, taken)) break;
  }
  return taken;
}

function pushNextEntry(stream: ReturnType<typeof opendirSync>, taken: Dirent[]): boolean {
  const entry = stream.readSync();
  if (entry === null) return false;
  taken.push(entry);
  return true;
}
