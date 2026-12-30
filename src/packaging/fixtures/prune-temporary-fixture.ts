/**
 * Fixtures shared by the prune-tmp tests that are split by subject: a disposable tmp root, a dead session's scratchpad, and the sweep as the tests run it.
 */
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { pruneTemporary as pruneTemporaryWithClaims, SCRATCHPAD_ROOT } from "../../prune-tmp/prune-tmp-program.ts";
import type { RootWithDeadScratchpad } from "./prune-temporary-fixture.types.ts";

export const DEAD_SESSION = "0b472b7e-ba86-4a9d-9f77-6793dc60461a";
export const PROJECT = "-home-agent-repos-a11y-witness";
export const HOUR_MS = 3_600_000;

/** A disposable tmp root, removed after the test that made it. */
export const makeRoot = (): string => temporaryDirectory("prune-tmp-fixture-");

/** A root holding one dead session's scratchpad, aged past the prune threshold. */
export function rootWithDeadScratchpad(): RootWithDeadScratchpad {
  const root = makeRoot();
  const dead = scratchpad(root, DEAD_SESSION);
  age(dead, 100);
  return { root, dead };
}

/**
 * Backdates every mtime `newestMtimeMs` reads, two levels beneath the entry included.
 * A fixture built now sits inside the activity window, so a test not about the window ages what should go cold.
 * @param path the entry to backdate
 * @param hours how many hours ago its mtimes are set
 */
export function age(path: string, hours: number): void {
  const when = new Date(Date.now() - hours * HOUR_MS);
  const walk = (target: string, depth: number): void => {
    for (const child of childrenOf(target)) if (depth > 0) walk(join(target, child), depth - 1);
    utimesSync(target, when, when);
  };
  walk(path, 2);
}

export function scratchpad(root: string, session: string): string {
  const path = join(root, SCRATCHPAD_ROOT, PROJECT, session);
  mkdirSync(join(path, "scratchpad"), { recursive: true });
  writeFileSync(join(path, "scratchpad", "notes.txt"), "work in progress\n");
  return path;
}

function childrenOf(directory: string): string[] {
  try { return readdirSync(directory, { withFileTypes: true }).map((entry) => entry.name); } catch { return []; }
}

/**
 * Every test that removes an entry or reads a claim runs through this wrapper, which hands the tool an always-free claim.
 * The tests about either pass their own `claim` and `record`, and read the log they pointed the removal log at.
 * @param root the disposable tmp root to sweep
 * @param dependencies the seams a test overrides, merged over the defaults
 */
export const pruneTemporary = (root: string, dependencies: NonNullable<Parameters<typeof pruneTemporaryWithClaims>[1]> = {}) =>
  pruneTemporaryWithClaims(root, { claim: () => ({ refused: false }), ...dependencies });
