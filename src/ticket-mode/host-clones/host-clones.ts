// @ts-check
/**
 * module: the host file's `clones`, read again while the board runs (HEY-706). It was read at the start only, so a key added for a renamed repository did nothing until a restart. The settings' own record is changed in place, as a
 * clone the board makes is, so every reader of the settings sees it. A file that cannot be read, does not parse, holds a relative path or names no clone keeps the last good one, so a half-written file never empties the board's list.
 * Each thread holds its own copy of the settings, so each reads the file for its own.
 */
import { readFile } from "node:fs/promises";

import { readClones } from "../../host-config/projects-and-clones-reading.ts";
import { messageOf } from "../../lib/attempt.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { log } from "../pool/journal-entry.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Clones, HostClonesContext, RereadClones, RereadEvery, StopRereading } from "./host-clones.types.ts";

/** Why each holder's last read of `clones` failed, so one reason is said once. */
const failures = new WeakMap<HostClonesContext, string>();

/**
 * Reads the host file's `clones` into `context`'s settings each time `every` says, and answers what stops it.
 * @param context the host file and the settings of a thread that holds its own copy
 * @param every the timer; a minute's when absent
 */
export function keepHostClonesRead(context: HostClonesContext & Pick<PoolContext, "settings">, every: RereadEvery = everyMinute): StopRereading {
  return every(() => refreshHostClones(context));
}

/**
 * Reads `clones` from the host file into the settings: keys are added, changed and removed.
 * @param context the pool, or a thread, with its host file and its settings
 */
export async function refreshHostClones(context: HostClonesContext & Pick<PoolContext, "settings">): Promise<void> {
  const read = await clonesIn(context);
  if (read === null) return;
  const held = context.settings.clones as Record<string, string>;
  const gone = Object.keys(held).filter((name) => !Object.hasOwn(read, name));
  for (const key of gone) Reflect.deleteProperty(held, key);
  Object.assign(held, read);
}

/** Runs `run` once a minute without holding the process. */
function everyMinute(run: RereadClones): StopRereading {
  const timer = setInterval(() => void run(), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

/** The `clones` the host file of `context` names now, or null, said once for each reason, when it names none that can be used. */
async function clonesIn(context: HostClonesContext): Promise<Clones | null> {
  try {
    return await usableClones(context);
  } catch (error) {
    sayOnce(context, messageOf(error).split("\n", 1)[0]);
    return null;
  }
}

/** The `clones` the host file of `context` names, read as the settings are at the start, and the last failure forgotten; throws when it names none. */
async function usableClones(context: HostClonesContext): Promise<Clones> {
  const file = context.hostFile ?? hostFilePath();
  const clones = readClones(JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>, file);
  if (clones === undefined || Object.keys(clones).length === 0) throw new Error(`${file} names no clone in \`clones\``);
  failures.delete(context);
  return clones;
}

function sayOnce(context: HostClonesContext, why: string): void {
  if (failures.get(context) === why) return;
  failures.set(context, why);
  log(`the host file's clones could not be read again, so the board keeps the ones it has: ${why}`);
}
