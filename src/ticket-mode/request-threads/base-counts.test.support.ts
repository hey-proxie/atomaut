/**
 * Test support: the synchronous calls of the board's modules as the base of a change has them. They are counted in the base's own tree, not read from its list: a call that reached main unlisted is in no list.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pinGitCli } from "../../lib/git/pin-git.ts";
import { resolveBase } from "../../lib/test-runs/pin-ratchet.ts";
import { BASELINE_FILE, baselineIn } from "../../packaging/blocking-calls/blocking-calls-growth-fixture.ts";
import { renamedSince } from "../../packaging/moved-entries/moved-entries-fixture.ts";
import { walkImports } from "./import-walk.test.support.ts";
import { callCounts } from "./synchronous-calls.test.support.ts";
import type { BaseCounts, BaseOptions, CallCounts, ReadModule, TreeRequest } from "./synchronous-calls.types.ts";

/**
 * What the base of `repository` makes and lists, walked from `seeds` in its own tree, so a module the change only now imports counts none there. A module the change renamed answers under its new path. Null when the base cannot be read.
 * @param repository the checkout whose change is judged
 * @param options where the base is read from
 * @param options.seeds the modules the walk starts from
 * @param options.environment the environment the base is resolved under
 * @param options.git what answers for git
 * @param options.renamed what names the files renamed since the base, new path to old
 */
export function countsAtBase(repository: string, { seeds, environment = process.env, git = pinGitCli, renamed = renamedSince }: BaseOptions): BaseCounts | null {
  const base = resolveBase(repository, environment, git);
  if ("unreadable" in base) return null;
  const { found, listed } = countsOfTree({ repository, ref: base.ref, seeds, git });
  const moves = renamed(repository, base.ref);
  return { found: underNewPaths(found, moves), listed: underNewPaths(listed, moves) };
}

/** `counts` with each module of `moves` (new path to old) answering under its new path. */
function underNewPaths(counts: CallCounts, moves: ReadonlyMap<string, string>): CallCounts {
  const newPaths = new Map([...moves].map(([now, before]) => [before, now]));
  return Object.fromEntries(Object.entries(counts).map(([file, count]) => [newPaths.get(file) ?? file, count]));
}

/** The counts of the tree `repository` has at `ref`, read with `git` and walked from `seeds`, in a folder that is removed again. */
function countsOfTree({ repository, ref, seeds, git }: TreeRequest): BaseCounts {
  const root = mkdtempSync(join(tmpdir(), "base-counts-"));
  try {
    return countsExtracted(root, { repository, ref, seeds, git });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function countsExtracted(root: string, { repository, ref, seeds, git }: TreeRequest): BaseCounts {
  git.extract(root, { repo: repository, ref, paths: ["src", "plugins", BASELINE_FILE] });
  const read = (file: string): string | null => (existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : null);
  return { found: boardCounts(seeds, read), listed: baselineIn(root).fileCalls ?? {} };
}

/**
 * The calls of each module reached from `seeds` that makes any.
 * @param seeds the modules the walk starts from
 * @param read a module's text
 */
export function boardCounts(seeds: readonly string[], read: ReadModule): CallCounts {
  const counts = Object.entries(callCounts(walkImports(seeds, { read }).reached, read));
  return Object.fromEntries(counts.filter(([file]) => file !== SHARED_WRITER));
}

/**
 * The one module not held to a count (HEY-490): the shared writer of the state files. Its synchronous writes are for a command, a test and the board's exit; the board itself writes through it off its thread, which its own test holds.
 * What it reads synchronously, its callers read before they moved to it.
 */
export const SHARED_WRITER = "src/lib/state-files/kept-writes.ts";
