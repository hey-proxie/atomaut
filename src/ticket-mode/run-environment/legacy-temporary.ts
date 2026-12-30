// @ts-check
/**
 * One bounded pass of the sweep over the shared temporary directory.
 * The sweep never lists or removes a huge directory in one go: it reads the directory as a stream and takes a bounded number of entries a pass.
 */

import { lstat } from "node:fs/promises";
import { join,resolve, sep } from "node:path";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { Budget } from "./bounded-removal.ts";
import type { LegacySweepOptions, LegacySweepState, LegacyTemporary, OpenEntriesMemo,OpenEntriesRead, Pass } from "./legacy-temporary.types.ts";
import { namesFrom } from "./legacy-temporary/directory-cursor.ts";
import { takeLegacy } from "./legacy-temporary/entry-removal.ts";
import { openEntriesOf } from "./legacy-temporary/open-entries.ts";
import { keptFor } from "./legacy-temporary/takeable-entries.ts";

/** A throwaway board names a legacy root of its own here, so that its sweep never takes an entry of the host's `/tmp`. The host never sets it. */
export const LEGACY_TMP_ROOT_ENV = "ATOMAUT_LEGACY_TMP_ROOT";

/**
 * The legacy root `environment` names, or `/tmp` when it names none or an empty one. PURE.
 * @param environment the process environment
 */
export const legacyRootOf = (environment: Readonly<NodeJS.ProcessEnv>): string => environment[LEGACY_TMP_ROOT_ENV] || "/tmp";

/** The shared temporary directory of the host, which every session used before it had a private one. */
export const LEGACY_TMP_ROOT = legacyRootOf(process.env);

/** The most names of `/tmp` one pass looks at, each with one `lstat`: a directory of any size costs this much a pass. */
export const LEGACY_EXAMINED_PER_PASS = 1000;

/** The furthest into the directory the cursor goes before it starts again from the front, so the names a pass skips are bounded too. */
export const LEGACY_CURSOR_LIMIT = 20_000;

export const newLegacySweepState = (): LegacySweepState => ({ skip: 0, doomed: [] });

/** The guard of a removal under `root`: a path is allowed only when it is inside an entry of `root`, never `root` itself and never above or beside it. */
const underRoot = (root: string) => (path: string): string => {
  const resolved = resolve(path);
  if (!resolved.startsWith(`${resolve(root)}${sep}`)) throw new Error(`legacy-tmp: refusing ${resolved}: not inside ${resolve(root)}`);
  return resolved;
};

/**
 * One pass over `/tmp` (`context.deps.legacyTmp`): the trees an earlier pass left half removed, then the next {@link LEGACY_EXAMINED_PER_PASS} names after the cursor, within `budget`. Does nothing when the pool names no directory
 * (every test, and an instance started without one). Never throws. The janitor `prune-tmp.ts` removes only the families it can name, so this pass clears the rest of the legacy entries.
 * @param context the pool's context, which holds the config and the cursor
 * @param budget how many removals this pass may spend
 */
export async function sweepLegacyTemporary(context: PoolContext, budget: Budget): Promise<void> {
  const config = context.deps.legacyTmp;
  const uid = config?.uid ?? process.getuid?.();
  if (config === undefined || uid === undefined || budget.left === 0) return;
  await sweepOrLog({ context: context, config, uid, budget });
}

async function sweepOrLog({ context, config, uid, budget }: LegacySweepOptions): Promise<void> {
  try {
    await sweepPass({ context, config, uid, budget });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`${config.root} could not be swept: ${(error as Error).message.split("\n", 1)[0]}`);
  }
}

async function sweepPass({ context, config, uid, budget }: LegacySweepOptions): Promise<void> {
  const state = context.legacySweep;
  const pass: Pass = { config, uid, dev: await deviceOf(config.root), now: context.now(), budget, isKept: keptFor(config.root, context.runTmpBase), open: openOnce(config), guard: underRoot(config.root) };
  await finishDoomed(pass, state);
  if (budget.left === 0) return;
  const { names, ended } = await namesFrom(config.root, state.skip, LEGACY_EXAMINED_PER_PASS);
  const { gone, reached } = await takeLegacy(pass, names, state);
  const next = state.skip + reached - gone;
  const isRoundDone = ended && reached === names.length;
  state.skip = isRoundDone || next > LEGACY_CURSOR_LIMIT ? 0 : next;
}

async function finishDoomed(pass: Pass, state: LegacySweepState): Promise<void> {
  const pending = state.doomed.splice(0);
  await takeLegacy(pass, pending, state);
  for (const name of pending) {
    if (!state.doomed.includes(name) && (await isThere(join(pass.config.root, name)))) state.doomed.push(name);
  }
}

/**
 * The open entries of `config.root`, read the first time they are asked for in a pass and remembered after, and said in the log when `/proc` could not be read.
 * @param config where the sweep looks, and as whom
 */
function openOnce(config: LegacyTemporary): OpenEntriesRead {
  let read: OpenEntriesMemo | undefined;
  return async () => {
    if (read === undefined) {
      read = { open: await openEntriesOf(config.root, config.procRoot) };
      if (read.open === null) log(`${config.procRoot ?? "/proc"} could not be listed, so no legacy entry of ${config.root} was taken: "no process holds it" was not read.`);
    }
    return read.open;
  };
}

async function isThere(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

const deviceOf = async (path: string): Promise<number> => {
  const info = await lstat(path);
  return info.dev;
};
