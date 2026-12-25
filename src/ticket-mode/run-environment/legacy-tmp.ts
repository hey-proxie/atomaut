// @ts-check
/** The sweep never lists or removes a huge directory in one go: it reads the directory as a stream and takes a bounded number of entries a pass. */
import { existsSync, lstatSync, opendirSync, readdirSync, readFileSync, readlinkSync, renameSync, unlinkSync, type Dirent, type Stats } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { type Budget, isRemovedWithin } from "./bounded-removal.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { log } from "../pool/pool-state.ts";

/** The shared temporary directory of the host, which every session used before it had a private one. */
export const LEGACY_TMP_ROOT = "/tmp";

/** How long an entry must have gone unmodified before the sweep takes it. */
export const LEGACY_MIN_AGE_MS = 24 * 60 * 60_000;

/** The most names of `/tmp` one pass looks at, each with one `lstat`: a directory of any size costs this much a pass. */
export const LEGACY_EXAMINED_PER_PASS = 1_000;

/** The furthest into the directory the cursor goes before it starts again from the front, so the names a pass skips are bounded too. */
export const LEGACY_CURSOR_LIMIT = 20_000;

/** The name a directory is renamed to before its removal starts, so a pass that stops half way can be finished by the next. */
export const DOOMED_PREFIX = ".org-sweep-";

/** The names a session keeps alive without writing to them, or the system owns. A dot entry is kept unless it is a half-removed tree of this sweep's own. */
const KEPT = /^(?:\.(?!org-sweep-)|claude-\d+$|tmux-\d+$|ssh-|systemd-private-|snap-private-tmp$)/;

/** Where the sweep looks and as whom: the directory (`/tmp`), the user whose entries it takes (the process's own when absent), and the `/proc` it asks which entries are open (the machine's when absent). */
export type LegacyTmp = Readonly<{ root: string; uid?: number; procRoot?: string }>;

/** What the pool remembers of the sweep between passes: how far into the directory the last pass got, and the half-removed trees to finish first. */
export type LegacySweepState = { skip: number; doomed: string[] };

export const newLegacySweepState = (): LegacySweepState => ({ skip: 0, doomed: [] });

/** The most children of a directory whose age is read to tell whether something still writes in it. */
const CHILDREN_READ = 200;

/** The guard of a removal under `root`: a path is allowed only when it is inside an entry of `root`, never `root` itself and never above or beside it. */
const underRoot = (root: string) => (path: string): string => {
  const resolved = resolve(path);
  if (!resolved.startsWith(`${resolve(root)}${sep}`)) throw new Error(`legacy-tmp: refusing ${resolved}: not inside ${resolve(root)}`);
  return resolved;
};

/** What one pass has to hand a removal: the config, the clock and the budget, and the open entries, asked for once and only when an entry is there to take. */
type Pass = { config: LegacyTmp; uid: number; dev: number; now: number; budget: Budget; keep: ReadonlySet<string>; open: () => Set<string> | null; guard: (path: string) => string };

/**
 * One pass over `/tmp` (`ctx.deps.legacyTmp`): the trees an earlier pass left half removed, then the next {@link LEGACY_EXAMINED_PER_PASS} names after the cursor, within `budget`. Does nothing when the pool names no directory
 * (every test, and an instance started without one). Never throws. The janitor `prune-tmp.ts` removes only the families it can name, so this pass clears the rest of the legacy entries.
 * @param ctx the pool's context, which holds the config and the cursor
 * @param budget how many removals this pass may spend
 */
export function sweepLegacyTmp(ctx: PoolContext, budget: Budget): void {
  const config = ctx.deps.legacyTmp;
  const uid = config?.uid ?? process.getuid?.();
  if (config === undefined || uid === undefined || budget.left === 0) return;
  sweepOrLog({ ctx, config, uid, budget });
}

function sweepOrLog({ ctx, config, uid, budget }: { ctx: PoolContext; config: LegacyTmp; uid: number; budget: Budget }): void {
  try {
    sweepPass({ ctx, config, uid, budget });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`${config.root} could not be swept: ${(err as Error).message.split("\n")[0]}`);
  }
}

function sweepPass({ ctx, config, uid, budget }: { ctx: PoolContext; config: LegacyTmp; uid: number; budget: Budget }): void {
  const state = ctx.legacySweep;
  const pass: Pass = { config, uid, dev: lstatSync(config.root).dev, now: ctx.now(), budget, keep: keptBase(config.root, ctx.runTmpBase), open: openOnce(config), guard: underRoot(config.root) };
  finishDoomed(pass, state);
  if (budget.left === 0) return;
  const { names, ended } = namesFrom(config.root, state.skip, LEGACY_EXAMINED_PER_PASS);
  const gone = takeLegacy(pass, names, state);
  const next = state.skip + names.length - gone;
  state.skip = ended || next > LEGACY_CURSOR_LIMIT ? 0 : next;
}

function finishDoomed(pass: Pass, state: LegacySweepState): void {
  const pending = state.doomed.splice(0);
  takeLegacy(pass, pending, state);
  state.doomed.push(...pending.filter((name) => !state.doomed.includes(name) && existsSync(join(pass.config.root, name))));
}

/**
 * The open entries of `config.root`, read the first time they are asked for in a pass and remembered after, and said in the log when `/proc` could not be read.
 * @param config where the sweep looks, and as whom
 */
function openOnce(config: LegacyTmp): () => Set<string> | null {
  let read: { open: Set<string> | null } | undefined;
  return () => {
    if (read === undefined) {
      read = { open: openEntriesOf(config.root, config.procRoot) };
      if (read.open === null) log(`${config.procRoot ?? "/proc"} could not be listed, so no legacy entry of ${config.root} was taken: "no process holds it" was not read.`);
    }
    return read.open;
  };
}

/** The names the processes of `procRoot` hold open, stand in, or listen on under `root`, as the entries' own names, or null when `/proc` cannot be listed ("nobody holds it" and "could not look" are not the same answer). */
export function openEntriesOf(root: string, procRoot = "/proc"): Set<string> | null {
  const pids = pidsOf(procRoot);
  if (pids === null) return null;
  const prefix = `${resolve(root)}${sep}`;
  const held = new Set<string>();
  const note = (target: string): void => { if (target.startsWith(prefix)) held.add(target.slice(prefix.length).split(sep)[0]!); };
  for (const pid of pids) {
    openNamesOfDir(join(procRoot, pid), note);
  }
  boundSocketEntries(root, procRoot, note);
  return held;
}

function pidsOf(procRoot: string): string[] | null {
  try {
    return readdirSync(procRoot).filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
}

function openNamesOfDir(dir: string, note: (target: string) => void): void {
  ["cwd", "exe"].forEach((link) => {
    try { note(readlinkSync(join(dir, link))); } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // gone, or not ours to read
    }
  });
  const fds = fdNamesOf(dir);
  fds.forEach((fd) => {
    try { note(readlinkSync(join(dir, "fd", fd))); } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // closed between the two calls
    }
  });
}

/**
 * The names of a process's open files, or none when the process is gone or not ours to read.
 * @param dir the process's directory in `/proc`
 */
function fdNamesOf(dir: string): string[] {
  try { return readdirSync(join(dir, "fd")); } catch { return []; }
}

/**
 * The names under `root` that the unix sockets of `procRoot` are bound to: a listening socket is no path in anyone's fd table, and its directory is how its clients find it.
 * @param root the directory the sweep takes entries of
 * @param procRoot the `/proc` the unix sockets are read from
 * @param note the function each name under `root` is given to
 */
function boundSocketEntries(root: string, procRoot: string, note: (target: string) => void): void {
  const table = unixSocketTableOf(procRoot);
  if (table === null) return;
  for (const line of table.split("\n")) {
    const path = line.trim().split(/\s+/).at(-1);
    if (path !== undefined && path.startsWith(`${resolve(root)}${sep}`)) note(path);
  }
}

function unixSocketTableOf(procRoot: string): string | null {
  try {
    return readFileSync(join(procRoot, "net", "unix"), "utf8");
  } catch {
    return null;
  }
}

/**
 * The entry of `root` that holds the pool's private base, when the base is inside `root`: it is the runs' own directory tree, whatever its age, and the run sweep alone clears it.
 * @param root the directory the sweep takes entries of
 * @param base the pool's private base, if it has one
 */
function keptBase(root: string, base: string | undefined): ReadonlySet<string> {
  const inside = base === undefined ? undefined : relative(resolve(root), resolve(base));
  return inside === undefined || inside === "" || inside.startsWith("..") ? new Set() : new Set([inside.split(sep)[0]!]);
}

/**
 * Take each of `names` that is legacy and open by no process, until the budget is spent. Returns how many no longer stand under their names.
 * @param pass the pass's config, clock and budget
 * @param names the entries to consider, by name in the directory
 * @param state the sweep's state, which keeps the half-removed trees
 */
function takeLegacy(pass: Pass, names: readonly string[], state: LegacySweepState): number {
  const { budget } = pass;
  const legacy = names.filter((name) => isTakeable(name, pass));
  const open = legacy.length === 0 ? null : pass.open();
  let gone = 0;
  for (const name of legacy.filter((each) => open?.has(each) === false)) {
    if (budget.left === 0) break;
    if (takeOne({ pass, name, state })) gone += 1;
  }
  return gone;
}

function isTakeable(name: string, pass: Pass): boolean {
  try {
    return takeableEntry(name, lstatSync(join(pass.config.root, name)), pass);
  } catch {
    return false;
  }
}

function takeableEntry(name: string, info: Stats, pass: Pass): boolean {
  const { config: { root }, uid, dev, now, keep } = pass;
  const old = !keep.has(name) && isLegacy(name, info, { uid, dev, now });
  return old && !(info.isDirectory() && !name.startsWith(DOOMED_PREFIX) && stillInUse(join(root, name), now));
}

function takeOne({ pass, name, state }: { pass: Pass; name: string; state: LegacySweepState }): boolean {
  const { config: { root } } = pass;
  try {
    take(pass, name, state);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`the legacy entry ${join(root, name)} could not be removed: ${(err as Error).message.split("\n")[0]}`);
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
export function isLegacy(name: string, info: Pick<Stats, "uid" | "dev" | "mtimeMs" | "isFile" | "isDirectory" | "isSymbolicLink">, { uid, dev, now }: Readonly<{ uid: number; dev: number; now: number }>): boolean {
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
function stillInUse(path: string, now: number): boolean {
  try {
    const stream = opendirSync(path);
    try {
      return idleBelow({ stream, path, now });
    } finally {
      stream.closeSync();
    }
  } catch {
    return true;
  }
}

function idleBelow({ stream, path, now }: { stream: ReturnType<typeof opendirSync>; path: string; now: number }): boolean {
  for (let read = 0; read < CHILDREN_READ; read++) {
    const verdict = childVerdict(stream.readSync(), path, now);
    if (verdict !== "idle") return verdict === "active";
  }
  return false;
}

function childVerdict(child: Dirent | null, path: string, now: number): "end" | "active" | "idle" {
  if (child === null) return "end";
  const info = lstatSync(join(path, child.name));
  return info.isSocket() || info.isFIFO() || now - info.mtimeMs < LEGACY_MIN_AGE_MS ? "active" : "idle";
}

/**
 * Take `name` out of the directory: a file or link is unlinked, a directory is renamed to {@link DOOMED_PREFIX} and removed within the budget, and kept in `state` to be finished when the budget ran out in it.
 * The rename is one atomic call: a tree the budget stopped half way no longer looks young, since removing its children refreshed its mtime, so the next pass finds it by its name and finishes it.
 * @param pass the pass's config, budget and guard
 * @param name the entry to take
 * @param state the sweep's state, which keeps the half-removed trees
 */
function take(pass: Pass, name: string, state: LegacySweepState): void {
  const { config: { root }, budget, guard } = pass;
  const path = join(root, name);
  if (!lstatSync(path).isDirectory()) {
    unlinkEntry(pass, path);
    return;
  }
  const doomed = name.startsWith(DOOMED_PREFIX) ? name : `${DOOMED_PREFIX}${name}`;
  if (doomed !== name) renameSync(guard(path), guard(join(root, doomed)));
  if (!isRemovedWithin(join(root, doomed), guard, budget)) state.doomed.push(doomed);
}

function unlinkEntry(pass: Pass, path: string): void {
  unlinkSync(pass.guard(path));
  pass.budget.spend();
}

/**
 * The next `take` names of `root` after the first `skip`, read from a stream and no further, and whether the directory ended inside them.
 * The cursor moves on because tmpfs lists the newest first, and a sweep that always began at the front would look only at the entries it must leave for ever.
 * @param root the directory the sweep takes entries of
 * @param skip how many names the cursor has passed
 * @param take how many names to read
 */
function namesFrom(root: string, skip: number, take: number): { names: string[]; ended: boolean } {
  const stream = opendirSync(root);
  try {
    return readNames({ stream, skip, take });
  } finally {
    stream.closeSync();
  }
}

function readNames({ stream, skip, take }: { stream: ReturnType<typeof opendirSync>; skip: number; take: number }): { names: string[]; ended: boolean } {
  const names: string[] = [];
  for (let seen = 0; seen < skip + take; seen++) {
    if (readNameInto({ stream, names, keep: seen >= skip })) return { names, ended: true };
  }
  return { names, ended: false };
}

function readNameInto({ stream, names, keep }: { stream: ReturnType<typeof opendirSync>; names: string[]; keep: boolean }): boolean {
  const entry = stream.readSync();
  if (entry === null) return true;
  if (keep) names.push(entry.name);
  return false;
}
