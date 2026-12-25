// @ts-check
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { TicketSettings } from "../settings/index.types.ts";
import type { BeforeSwap, ClaudeConfig, RenameUnlessRaced, SwapIn, TrustCheck, TrustedConfig, TrustRecorder, TrustWrite } from "./claude-trust.types.ts";

/** The permission bits of a file's mode. */
const PERMISSION_BITS = 0o777;
/** A new config is the owner's alone, as Claude Code makes it. */
const OWNER_ONLY = 0o600;

/** How many times a write that found the file changed under it makes its change again before it gives up. */
const SWAP_TRIES = 5;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The text of the file at `path`, or null when there is none. */
const textOf = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null);

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

/**
 * The folders the board trusts once for every run, from `settings`: the state directory's `tickets`, where each run's own directory is made, and the worktree root, where each
 * run's folder is. Every run folder the board makes lies under one of them (`pool-paths.ts`, `pool-state.ts`). Claude Code rewrites its whole config from the copy it last read, so a record
 * written per run could be lost; a root's record, written once, is in every copy read after it. PURE.
 */
export function trustRoots(settings: Pick<TicketSettings, "stateDir" | "worktreeRoot">): string[] {
  return [...new Set([join(settings.stateDir, "tickets"), settings.worktreeRoot].map((root) => resolve(root)))];
}

/**
 * The pool's default pre-trust: {@link ensureTrusted} on the real config Claude Code reads, from `env`, with the board's `roots`. In a test run (`ATOMAUT_UNDER_TEST` set, to anything, by
 * the rstest config) it writes and checks nothing: a test that builds a pool without its own `isTrustDirectories` must never write the person's `~/.claude.json`. Claude Code asks about a folder given with
 * `--add-dir` that has no trust record, even under `--dangerously-skip-permissions`. PURE: the function it returns does the I/O.
 * @param environment the environment the config path is read from
 * @param roots the folders the board trusts
 */
export function defaultTrustDirectories(environment: Readonly<Record<string, string | undefined>>, roots: readonly string[]): TrustRecorder {
  if (environment.ATOMAUT_UNDER_TEST !== undefined) return () => {};
  const path = claudeConfigPath(environment);
  return (directories) => {
    ensureTrusted(directories, { path, roots });
  };
}

/**
 * Make sure Claude Code's config at `path` trusts each of `runDirectories`: write the records for them and the `roots` ({@link recordsFor}), call `afterWrite`, read the file back, and
 * check each is trusted by its own record or a parent's. A read-back that finds one is not (another writer put back an older copy) writes once more. Throws, naming each folder not trusted
 * and the path, when the second read-back still finds one; and throws as {@link isTrustDirectories} does when the file cannot be written. The caller then does not start Claude. The read-back covers
 * a lost update from Claude Code, which no lock here can stop. A dialog that shows anyway is a defect the board names (`trust-defect.ts`).
 * @param runDirectories the run folders to trust
 */
export function ensureTrusted(runDirectories: readonly string[], { path, roots, afterWrite = () => {} }: TrustCheck): void {
  const check = { path, roots, afterWrite };
  const missing = untrustedAfterWrite(runDirectories, check);
  const stillMissing = missing.length === 0 ? missing : untrustedAfterWrite(runDirectories, check);
  if (stillMissing.length > 0) throw new Error(`Claude Code's config does not trust ${stillMissing.join(" or ")}: ${path} lost its trust records after a first write and a second`);
}

/**
 * One write to `path` of the records for `runDirectories` and the `roots`, then `afterWrite`, then the read-back, as {@link ensureTrusted} makes it: the folders of `runDirectories` the config read back does not trust.
 *
 * @param runDirectories the run folders to trust
 */
function untrustedAfterWrite(runDirectories: readonly string[], { path, roots, afterWrite }: Required<TrustCheck>): string[] {
  isTrustDirectories(recordsFor(runDirectories, roots), { path });
  afterWrite();
  const config = readConfig(path);
  return runDirectories.map((directory) => resolve(directory)).filter((directory) => !isTrusted(config, directory));
}

/**
 * The records a start writes for `runDirectories`: each of `roots`, and each run folder under none of them. PURE.
 *
 * @param runDirectories the run folders to record
 * @param roots the folders the board trusts
 */
export function recordsFor(runDirectories: readonly string[], roots: readonly string[]): string[] {
  return [...roots, ...runDirectories.filter((directory) => roots.every((root) => !isUnder(directory, root)))];
}

/** Is `directory` the folder `root` or a folder under it? By path segment, so `/a/tickets` holds `/a/tickets/X` but not `/a/tickets-old/X`. PURE. */
export function isUnder(directory: string, root: string): boolean {
  const path = relative(resolve(root), resolve(directory));
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

/** Does `config` trust `directory`: is there a record with `hasTrustDialogAccepted: true` for it or for one of its parents, the walk Claude Code makes? False when there is no `projects`. PURE. */
export function isTrusted(config: ClaudeConfig, directory: string): boolean {
  const projects = isRecord(config.projects) ? config.projects : {};
  return foldersUp(directory).some((folder) => {
    const entry = projects[folder];
    return isRecord(entry) && entry.hasTrustDialogAccepted === true;
  });
}

/** `directory` as an absolute path, and each of its parents up to the root folder. PURE. */
function foldersUp(directory: string): string[] {
  let current = resolve(directory);
  const folders = [current];
  while (dirname(current) !== current) {
    current = dirname(current);
    folders.push(current);
  }

  return folders;
}

/** The config at `path`, read back. Throws naming the path when it cannot be read or parsed. */
function readConfig(path: string): ClaudeConfig {
  try {
    return parsed(textOf(path));
  } catch (error) {
    throw new Error(`${path}: ${Error.isError(error) ? error.message : String(error)}`, { cause: error });
  }
}

/**
 * Record each of `directories` as trusted in the Claude Code config at `path`, writing only when one is not yet, and never over another writer's change ({@link trySwap}). A missing file is
 * created holding only `projects`. Throws, naming the path and leaving the file as it is, when it cannot be read or parsed, its `projects` is not an object, or it changed under every
 * one of {@link SWAP_TRIES} tries. `beforeSwap` runs before each swap's last read, for a test. Returns whether it wrote.
 * @param directories the folders to trust
 */
export function isTrustDirectories(directories: readonly string[], { path, beforeSwap = () => {} }: TrustWrite): boolean {
  try {
    return isSwapWritten(fileOf(path), directories, beforeSwap);
  } catch (error) {
    throw new Error(`${path}: ${Error.isError(error) ? error.message : String(error)}`, { cause: error });
  }
}

function isSwapWritten(target: string, directories: readonly string[], beforeSwap: BeforeSwap): boolean {
  for (let tries = 0; tries < SWAP_TRIES; tries += 1) {
    const done = trySwap(target, directories, beforeSwap);
    if (done !== "raced") return done === "written";
  }
  throw new Error(`it changed under each of ${SWAP_TRIES} tries to write it, so it was left as another writer left it`);
}

/**
 * The file the config is written to: `path` itself, or, when `path` is a symlink (a config kept in a dotfiles folder), the file it links to, so the rename never replaces the link. A link
 * to nothing throws: writing there would cut the link off from wherever its file is meant to be.
 */
function fileOf(path: string): string {
  if (!existsSync(path) && !isLink(path)) return path;
  if (!existsSync(path)) throw new Error("it is a symlink to nothing, so it was left as it is");
  return realpathSync(path);
}

/**
 * One try: read the file `target`, trust each of `directories` in it, write it to a temp file, call `beforeSwap`, and rename the temp file over `target` only if it still reads as it did. `"unchanged"` when every directory was trusted,
 * `"written"`, or `"raced"` when another writer changed the file meanwhile, which leaves it as that writer left it.
 * @param target the config file
 * @param directories the folders to trust
 * @param beforeSwap the step run before the swap
 */
function trySwap(target: string, directories: readonly string[], beforeSwap: BeforeSwap): "unchanged" | "written" | "raced" {
  const before = textOf(target);
  const { config, changed } = withTrusted(parsed(before), directories);
  return changed ? swapIn({ target, before, config, beforeSwap }) : "unchanged";
}

function swapIn({ target, before, config, beforeSwap }: SwapIn): "written" | "raced" {
  const temporary = join(dirname(target), `.claude.json.agent-org-${process.pid}-${Date.now()}.tmp`);
  const mode = before === null ? OWNER_ONLY : statSync(target).mode & PERMISSION_BITS;
  try {
    writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode });
    return renameUnlessRaced({ target, temp: temporary, before, beforeSwap });
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Runs `beforeSwap`, then renames `temp` over `target` if `target` still reads as `before`; otherwise removes `temp` and reports `"raced"`. */
function renameUnlessRaced({ target, temp, before, beforeSwap }: RenameUnlessRaced): "written" | "raced" {
  beforeSwap();
  if (textOf(target) !== before) {
    rmSync(temp, { force: true });
    return "raced";
  }
  renameSync(temp, target);
  return "written";
}

/** The config `text` holds: none for no file. Throws when it is not a JSON object, so it is never overwritten. */
function parsed(text: string | null): ClaudeConfig {
  if (text === null) return {};
  const value = parseJson(text);
  if (!isRecord(value)) throw new Error("it does not hold a JSON object, so it was left as it is");
  return value;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`it could not be read as JSON (${Error.isError(error) ? error.message : String(error)}), so it was left as it is`, { cause: error });
  }
}

/**
 * `config` with `projects[directory].hasTrustDialogAccepted = true` for each of `directories`, as absolute paths. Every other key, and every other field of a project entry, is kept. A directory already
 * trusted is left alone, and `changed` says whether anything was added. Throws when `projects` is there and is not an object: what it holds is not this code's to replace. PURE.
 * @param config the config read
 * @param directories the folders to trust
 */
export function withTrusted(config: ClaudeConfig, directories: readonly string[]): TrustedConfig {
  if (config.projects !== undefined && !isRecord(config.projects)) throw new Error("its `projects` is not a JSON object, so it was left as it is");
  const projects: Record<string, unknown> = isRecord(config.projects) ? { ...config.projects } : {};
  const missing = directories.map((each) => resolve(each)).filter((directory) => !isTrustAccepted(projects[directory]));
  for (const directory of missing) projects[directory] = withTrustAccepted(projects[directory]);
  return missing.length === 0 ? { config, changed: false } : { config: { ...config, projects }, changed: true };
}

function isTrustAccepted(entry: unknown): boolean {
  return isRecord(entry) && entry.hasTrustDialogAccepted === true;
}

function withTrustAccepted(entry: unknown): Record<string, unknown> {
  return { ...(isRecord(entry) ? entry : {}), hasTrustDialogAccepted: true };
}

/**
 * The global config Claude Code reads: `$CLAUDE_CONFIG_DIR/.claude.json` when `env` sets that, else `.claude.json` in `home`. PURE.
 *
 * @param environment the environment the config path is read from
 */
export function claudeConfigPath(environment: Readonly<Record<string, string | undefined>>, home: string = homedir()): string {
  const directory = environment.CLAUDE_CONFIG_DIR;
  return join(directory === undefined || directory === "" ? home : directory, ".claude.json");
}
