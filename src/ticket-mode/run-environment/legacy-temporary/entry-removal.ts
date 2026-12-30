// @ts-check
/** Taking the legacy entries no process holds: a file is unlinked, a directory set aside under a new name and removed within the budget. */

import { lstat,rename, unlink } from "node:fs/promises";
import { join } from "node:path";

import { openOwnDirectory } from "../../../lib/state-files/set-aside.ts";
import { log } from "../../pool/pool-state.ts";
import { isRemovedWithin } from "../bounded-removal.ts";
import type { Guard } from "../bounded-removal.types.ts";
import type { LegacySweepState,Pass } from "../legacy-temporary.types.ts";
import type { Taken, TakeOneOptions } from "./entry-removal.types.ts";
import { DOOMED_PREFIX,takeableOf } from "./takeable-entries.ts";

/**
 * Take each of `names` that is legacy and open by no process, until the budget is spent. Answers how many no longer stand under their names, and how many names the pass got through: those after are still to be tried.
 * @param pass the pass's config, clock and budget
 * @param names the entries to consider, by name in the directory
 * @param state the sweep's state, which keeps the half-removed trees
 */
export async function takeLegacy(pass: Pass, names: readonly string[], state: LegacySweepState): Promise<Taken> {
  const { budget } = pass;
  const legacy = await takeableOf(names, pass);
  const open = legacy.length === 0 ? null : await pass.open();
  let gone = 0;
  const orphans = legacy.filter((each) => open?.has(each) === false);
  for (const name of orphans) {
    if (budget.left === 0) return { gone, reached: names.indexOf(name) };
    if (await didTakeOne({ pass, name, state })) gone += 1;
  }
  return { gone, reached: names.length };
}

async function didTakeOne({ pass, name, state }: TakeOneOptions): Promise<boolean> {
  const { config: { root } } = pass;
  try {
    await take(pass, name, state);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`the legacy entry ${join(root, name)} could not be removed: ${(error as Error).message.split("\n", 1)[0]}`);
    return false;
  }
}

/**
 * Take `name` out of the directory: a file or link is unlinked, a directory is renamed to {@link DOOMED_PREFIX} and removed within the budget, and kept in `state` to be finished when the budget ran out in it.
 * The rename is one atomic call: a tree the budget stopped half way no longer looks young, since removing its children refreshed its mtime, so the next pass finds it by its name and finishes it.
 * @param pass the pass's config, budget and guard
 * @param name the entry to take
 * @param state the sweep's state, which keeps the half-removed trees
 */
async function take(pass: Pass, name: string, state: LegacySweepState): Promise<void> {
  const { config: { root }, uid, budget, guard } = pass;
  const path = join(root, name);
  if (!(await isFolder(path))) {
    await unlinkEntry(pass, path);
    return;
  }
  const doomed = name.startsWith(DOOMED_PREFIX) ? name : `${DOOMED_PREFIX}${name}`;
  if (doomed !== name) await rename(guard(path), guard(join(root, doomed)));
  if (!(await isRemovedWithin(join(root, doomed), openingGuard(guard, uid), budget))) state.doomed.push(doomed);
}

/** `guard` for the removal of a set-aside entry: a directory it passes is also given its owner's permissions, so that it can be listed and emptied, when `uid` owns it. */
const openingGuard = (guard: Guard, uid: number) => (path: string): string => {
  const allowed = guard(path);
  openOwnDirectory(allowed, uid);
  return allowed;
};

async function unlinkEntry(pass: Pass, path: string): Promise<void> {
  await unlink(pass.guard(path));
  pass.budget.spend();
}

const isFolder = async (path: string): Promise<boolean> => {
  const info = await lstat(path);
  return info.isDirectory();
};
