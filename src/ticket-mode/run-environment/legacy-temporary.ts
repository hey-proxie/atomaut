// @ts-check
/** The sweep never lists or removes a huge directory in one go: it reads the directory as a stream and takes a bounded number of entries a pass. */
import { realpathSync } from "node:fs";
import { lstat, opendir, readdir, readFile, readlink, rename, unlink } from "node:fs/promises";
import type { Dirent, Stats } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { Budget } from "./bounded-removal.ts";
import type { Guard } from "./bounded-removal.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { RUN_TMP_PREFIX } from "../../test-host/session-temporary.ts";
import { log } from "../pool/pool-state.ts";
import { isRemovedWithin } from "./bounded-removal.ts";
import { BOARD_SET_ASIDE_PREFIX, openOwnDirectory } from "../../lib/state-files/set-aside.ts";
import type { LegacyTemporary, LegacySweepState, Pass, LegacySweepOptions, OpenEntriesRead, OpenEntriesMemo, OpenEntryNote, TakeOneOptions, LegacyJudge, IdleCheck, NamesRead, NamesReadOptions, NameReadOptions, KeptName, Taken } from "./legacy-temporary.types.ts";

/** A throwaway board names a legacy root of its own here, so that its sweep never takes an entry of the host's `/tmp`. The host never sets it. */
export const LEGACY_TMP_ROOT_ENV = "ATOMAUT_LEGACY_TMP_ROOT";

/**
 * The legacy root `environment` names, or `/tmp` when it names none or an empty one. PURE.
 * @param environment the process environment
 */
export const legacyRootOf = (environment: Readonly<NodeJS.ProcessEnv>): string => environment[LEGACY_TMP_ROOT_ENV] || "/tmp";

/** The shared temporary directory of the host, which every session used before it had a private one. */
export const LEGACY_TMP_ROOT = legacyRootOf(process.env);

/** How long an entry must have gone unmodified before the sweep takes it. */
export const LEGACY_MIN_AGE_MS = 24 * 60 * 60_000;

/** The most names of `/tmp` one pass looks at, each with one `lstat`: a directory of any size costs this much a pass. */
export const LEGACY_EXAMINED_PER_PASS = 1_000;

/** The furthest into the directory the cursor goes before it starts again from the front, so the names a pass skips are bounded too. */
export const LEGACY_CURSOR_LIMIT = 20_000;

/** The name a directory is renamed to before its removal starts, so a pass that stops half way can be finished by the next. */
export const DOOMED_PREFIX = BOARD_SET_ASIDE_PREFIX;

/** The names a session keeps alive without writing to them, or the system owns. A dot entry is kept unless it is a half-removed tree of this sweep's own. */
const KEPT = /^(?:\.(?!org-sweep-)|claude-\d+$|tmux-\d+$|ssh-|systemd-private-|snap-private-tmp$)/;
export const newLegacySweepState = (): LegacySweepState => ({ skip: 0, doomed: [] });

/** The most children of a directory whose age is read to tell whether something still writes in it. */
const CHILDREN_READ = 200;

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

/** The names the processes of `procRoot` hold open, stand in, or listen on under `root`, as the entries' own names, or null when `/proc` cannot be listed ("nobody holds it" and "could not look" are not the same answer). */
export async function openEntriesOf(root: string, procRoot = "/proc"): Promise<Set<string> | null> {
  const pids = await pidsOf(procRoot);
  if (pids === null) return null;
  const prefix = `${resolve(root)}${sep}`;
  const held = new Set<string>();
  const note: OpenEntryNote = (target: string): void => { if (target.startsWith(prefix)) held.add(target.slice(prefix.length).split(sep)[0]!); };
  for (const pid of pids) {
    await openNamesOfDirectory(join(procRoot, pid), note);
  }
  await boundSocketEntries(root, procRoot, note);
  return held;
}

async function pidsOf(procRoot: string): Promise<string[] | null> {
  try {
    const names = await readdir(procRoot);
    return names.filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
}

async function openNamesOfDirectory(directory: string, note: OpenEntryNote): Promise<void> {
  for (const link of ["cwd", "exe"]) {
    try { note(await readlink(join(directory, link))); } catch {
      // gone, or not ours to read
    }
  }
  const fds = await fdNamesOf(directory);
  for (const fd of fds) {
    try { note(await readlink(join(directory, "fd", fd))); } catch {
      // closed between the two calls
    }
  }
}

/**
 * The names of a process's open files, or none when the process is gone or not ours to read.
 * @param directory the process's directory in `/proc`
 */
async function fdNamesOf(directory: string): Promise<string[]> {
  try { return await readdir(join(directory, "fd")); } catch { return []; }
}

/**
 * The names under `root` that the unix sockets of `procRoot` are bound to: a listening socket is no path in anyone's fd table, and its directory is how its clients find it.
 * @param root the directory the sweep takes entries of
 * @param procRoot the `/proc` the unix sockets are read from
 * @param note the function each name under `root` is given to
 */
async function boundSocketEntries(root: string, procRoot: string, note: OpenEntryNote): Promise<void> {
  const table = await unixSocketTableOf(procRoot);
  if (table === null) return;
  for (const line of table.split("\n")) {
    const path = line.trim().split(/\s+/).at(-1);
    if (path !== undefined && path.startsWith(`${resolve(root)}${sep}`)) note(path);
  }
}

async function unixSocketTableOf(procRoot: string): Promise<string | null> {
  try {
    return await readFile(join(procRoot, "net", "unix"), "utf8");
  } catch {
    return null;
  }
}

/**
 * Which entries of `root` are the runs' own, whatever their age, so that the run sweep alone clears them: the entry that holds the pool's private base, or each run directory when `root` is the base. The base is read both as
 * it is written and where its links lead, since either may be inside `root`.
 * @param root the directory the sweep takes entries of
 * @param base the pool's private base, if it has one
 */
function keptFor(root: string, base: string | undefined): KeptName {
  if (base === undefined) return () => false;
  const places = [relative(resolve(root), resolve(base)), relative(realPathOf(root), realPathOf(base))];
  const holders = new Set(places.map((place) => place.split(sep)[0]!));
  const isBase = places.includes("");
  return (name) => holders.has(name) || (isBase && name.startsWith(RUN_TMP_PREFIX));
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Take each of `names` that is legacy and open by no process, until the budget is spent. Answers how many no longer stand under their names, and how many names the pass got through: those after are still to be tried.
 * @param pass the pass's config, clock and budget
 * @param names the entries to consider, by name in the directory
 * @param state the sweep's state, which keeps the half-removed trees
 */
async function takeLegacy(pass: Pass, names: readonly string[], state: LegacySweepState): Promise<Taken> {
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


async function takeableOf(names: readonly string[], pass: Pass): Promise<string[]> {
  const takeable: string[] = [];
  for (const name of names) {
    if (await isTakeable(name, pass)) takeable.push(name);
  }
  return takeable;
}
async function isTakeable(name: string, pass: Pass): Promise<boolean> {
  try {
    return await isTakeableEntry(name, await lstat(join(pass.config.root, name)), pass);
  } catch {
    return false;
  }
}

async function isTakeableEntry(name: string, info: Stats, pass: Pass): Promise<boolean> {
  const { config: { root }, uid, dev, now, isKept } = pass;
  const isOld = !isKept(name) && isLegacy(name, info, { uid, dev, now });
  return isOld && !(info.isDirectory() && !name.startsWith(DOOMED_PREFIX) && await isStillInUse(join(root, name), now));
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
 * Is `name`, as `info` reads it, an entry this sweep takes: the user's own, on the same filesystem as the directory (`dev`: a mount point is not litter), a file, directory or link, not kept by name, and old (a half-removed
 * tree of this sweep's is taken at any age)? PURE.
 * @param name the entry's name in the directory
 * @param info the entry's stat, as `lstat` read it
 * @param given the user, filesystem and clock the entry is judged by
 * @param given.uid the user the sweep takes entries of
 * @param given.dev the filesystem of the directory
 * @param given.now the time the pass runs at, in epoch milliseconds
 */
export function isLegacy(name: string, info: Pick<Stats, "uid" | "dev" | "mtimeMs" | "isFile" | "isDirectory" | "isSymbolicLink">, { uid, dev, now }: LegacyJudge): boolean {
  if (info.uid !== uid || info.dev !== dev || KEPT.test(name)) return false;
  if (!info.isFile() && !info.isDirectory() && !info.isSymbolicLink()) return false;
  return name.startsWith(DOOMED_PREFIX) || now - info.mtimeMs >= LEGACY_MIN_AGE_MS;
}

/**
 * Is a directory still in use below its own mtime? A directory's mtime moves when an entry is added or removed, and a daemon that rewrites a lock file or a log in place never moves it, so the age of its first
 * {@link CHILDREN_READ} children counts too; a socket or pipe in it means a server may be listening there, and a directory that cannot be read is not known to be idle. PURE of the clock: reads the directory.
 * @param path the directory to ask
 * @param now the time the pass runs at, in epoch milliseconds
 */
async function isStillInUse(path: string, now: number): Promise<boolean> {
  try {
    await using stream = await opendir(path);
    return await isIdleBelow({ stream, path, now });
  } catch {
    return true;
  }
}

async function isIdleBelow({ stream, path, now }: IdleCheck): Promise<boolean> {
  for (let read = 0; read < CHILDREN_READ; read++) {
    const verdict = await childVerdict(await stream.read(), path, now);
    if (verdict !== "idle") return verdict === "active";
  }
  return false;
}

async function childVerdict(child: Dirent | null, path: string, now: number): Promise<"end" | "active" | "idle"> {
  if (child === null) return "end";
  const info = await lstat(join(path, child.name));
  return info.isSocket() || info.isFIFO() || now - info.mtimeMs < LEGACY_MIN_AGE_MS ? "active" : "idle";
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

/**
 * The next `take` names of `root` after the first `skip`, read from a stream and no further, and whether the directory ended inside them.
 * The cursor moves on because tmpfs lists the newest first, and a sweep that always began at the front would look only at the entries it must leave for ever.
 * @param root the directory the sweep takes entries of
 * @param skip how many names the cursor has passed
 * @param take how many names to read
 */
async function namesFrom(root: string, skip: number, take: number): Promise<NamesRead> {
  await using stream = await opendir(root);
  return await readNames({ stream, skip, take });
}

async function readNames({ stream, skip, take }: NamesReadOptions): Promise<NamesRead> {
  const names: string[] = [];
  for (let seen = 0; seen < skip + take; seen++) {
    if (await didReadNameInto({ stream, names, keep: seen >= skip })) return { names, ended: true };
  }
  return { names, ended: false };
}

async function didReadNameInto({ stream, names, keep }: NameReadOptions): Promise<boolean> {
  const entry = await stream.read();
  if (entry === null) return true;
  if (keep) names.push(entry.name);
  return false;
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

const isFolder = async (path: string): Promise<boolean> => {
  const info = await lstat(path);
  return info.isDirectory();
};
