// @ts-check
/**
 * This is the only code that writes Codex's config, and it writes for the host file's repositories only, never for a path it is handed.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";

/** What the trust code reads of the machine: the environment (`CODEX_HOME`, `HOME`) and the host file's checkouts by repository name. */
export type TrustSeams = Readonly<{ env: Readonly<Record<string, string | undefined>>; clones: Readonly<Record<string, string>> }>;

/**
 * Whether `root` is one of the host file's repositories: its canonical path equals a clone's. A path under a clone, or a symlink to somewhere else, is not.
 * @param root the path to test
 * @param clones the host file's checkouts by repository name
 */
export const isHostRepository = (root: string, clones: TrustSeams["clones"]): boolean => hostRepositories(clones).includes(canonicalPath(root));

/**
 * A path as Codex and git name it: absolute, no trailing slash, symlinks resolved when the path exists.
 * @param path the path to canonicalize
 */
export function canonicalPath(path: string): string {
  try {
    return realpathSync(resolve(path));
  } catch {
    return resolve(path);
  }
}

/**
 * The host file's repositories, canonical and without a repeat: the roots Codex may be told to trust.
 * @param clones the host file's checkouts by repository name
 */
export function hostRepositories(clones: TrustSeams["clones"]): string[] {
  return [...new Set(Object.values(clones).map(canonicalPath))];
}

/** Codex's config as it can be read: its text, what it parses to and what it holds under `projects`, or the refusal that names why it cannot be used. A file that does not exist reads as empty. */
export type TrustConfig = Readonly<{ file: string; text: string; parsed: Readonly<Record<string, unknown>>; projects: Readonly<Record<string, unknown>> }> | TrustRefusal;

/** The refusal that names the config file and why it cannot be used. */
type TrustRefusal = Readonly<{ file: string; refusal: string }>;

/**
 * A TOML table as `smol-toml` parses it: a plain object with no prototype (a date or an array is not one).
 * @param value the parsed value to test
 */
const isTable = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && [null, Object.prototype].includes(Object.getPrototypeOf(value));

/** The modes of what is created: a folder only its owner enters, and a config only its owner reads (Codex's own). */
const PRIVATE_DIRECTORY = 0o700;
const PRIVATE_FILE = 0o600;
const PERMISSION_BITS = 0o777;

/**
 * A string as a TOML basic string: quoted, with the characters TOML forbids bare escaped (JSON's escapes, and the delete character JSON leaves).
 * @param value the string to quote
 */
const tomlString = (value: string): string => JSON.stringify(value).replaceAll("\u007f", "\\u007f");

/**
 * The text that adds a trusted entry for `root` after `text`. Codex stops on a trust dialog nobody answers for a root with no entry, so the entry is added, and it is appended rather than serialised again, which would lose the person's comments.
 * @param text the config's text as it is now
 * @param root the canonical root to trust
 */
export const trustEntryAppended = (text: string, root: string): string => `${text}${text === "" ? "" : "\n"}[projects.${tomlString(root)}]\ntrust_level = "trusted"\n`;

/** What `ensureTrusted` did: added an entry, found one and left it, found the root is not the host file's, or refused the file. */
export type Ensured =
  | Readonly<{ kind: "added"; root: string; file: string }>
  | Readonly<{ kind: "present"; root: string; file: string; level: string }>
  | Readonly<{ kind: "not-host"; root: string; reason: string }>
  | Readonly<{ kind: "refused"; file: string; reason: string }>;

/**
 * The host file's repositories Codex does not trust, with the `trust_level` each holds (`"absent"` for no entry), or the refusal naming the config when it cannot be read.
 * @param seams the environment and the host file's checkouts
 */
export function untrustedHostRepositories(seams: TrustSeams): { file: string; untrusted: { root: string; level: string }[] } | { file: string; refusal: string } {
  const config = readTrustConfig(codexConfigFile(seams.env));
  if ("refusal" in config) return { file: config.file, refusal: config.refusal };
  const levels = hostRepositories(seams.clones).map((root) => ({ root, level: trustLevelOf(config.projects, root) }));
  return { file: config.file, untrusted: levels.filter(({ level }) => level !== "trusted") };
}

/**
 * Where Codex keeps its config: `$CODEX_HOME/config.toml`, else `$HOME/.codex/config.toml`. The rule core's `codexConfigPath` uses, over the env the plugin is given.
 * @param env the environment the plugin is given
 */
export function codexConfigFile(env: TrustSeams["env"]): string {
  const codexHome = env.CODEX_HOME;
  const home = env.HOME;
  return join(codexHome !== undefined && codexHome !== "" ? codexHome : join(home !== undefined && home !== "" ? home : homedir(), ".codex"), "config.toml");
}

/**
 * Reads and parses Codex's config. A missing file is an empty config; one that cannot be read or does not parse is a refusal naming the file.
 * @param file the path of Codex's config file
 */
export function readTrustConfig(file: string): TrustConfig {
  const text = readConfigText(file);
  return typeof text === "string" ? parsedTrustConfig(file, text) : text;
}

/**
 * The text of the config at `file`, empty when the file does not exist, or the refusal when it cannot be read.
 * @param file the path of Codex's config file
 */
function readConfigText(file: string): string | TrustRefusal {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    return { file, refusal: `${file} could not be read (${(error as Error).message})` };
  }
}

/**
 * The config that `text`, read from `file`, parses to, or the refusal when it does not parse as TOML.
 * @param file the path the text was read from
 * @param text the config's text
 */
function parsedTrustConfig(file: string, text: string): TrustConfig {
  try {
    const parsed = parse(text);
    return withProjects({ file, text, parsed });
  } catch (error) {
    return { file, refusal: `${file} does not parse as TOML (${(error as Error).message}), so Codex could not start on it either` };
  }
}

/**
 * The config of `read`, with its `projects` table, or the refusal when `projects` cannot take a trust entry.
 * @param read the parsed config and where it was read from
 * @param read.file the path the config was read from
 * @param read.text the config's text as it was read
 * @param read.parsed what the text parses to
 */
function withProjects({ file, text, parsed }: Readonly<{ file: string; text: string; parsed: Record<string, unknown> }>): TrustConfig {
  const projects = projectsOf(parsed, file);
  return "refusal" in projects ? { file, refusal: projects.refusal } : { file, text, parsed, projects: projects.projects };
}

/**
 * The `projects` table of a parsed config, or the refusal when `projects` is something else (an inline value, an array).
 * @param parsed the config as it parses
 * @param file the path the config was read from
 */
function projectsOf(parsed: Record<string, unknown>, file: string): { projects: Record<string, unknown> } | { refusal: string } {
  if (!Object.hasOwn(parsed, "projects")) return { projects: {} };
  return isTable(parsed.projects) ? { projects: parsed.projects } : { refusal: `${file} defines \`projects\` as something other than a table, so a trust entry cannot be added to it` };
}

/**
 * The word Codex's config holds for a root: its `trust_level`, `"unset"` for an entry with none, and `"absent"` for a root with no entry.
 * @param projects the config's `projects` table
 * @param root the canonical root to look up
 */
export function trustLevelOf(projects: Readonly<Record<string, unknown>>, root: string): string {
  if (!Object.hasOwn(projects, root)) return "absent";
  const entry = projects[root];
  return isTable(entry) && typeof entry.trust_level === "string" ? entry.trust_level : "unset";
}

/**
 * What the port is given to trust a review's repository before its reviewer starts (`Seams.codexTrust`): where the clone root is, what trusts it, and where the news goes.
 * @param deps the environment, the host file's checkouts, the async exec and the log
 */
export function codexTrustSeam(deps: Pick<PluginDeps, "env" | "clones" | "execAsync" | "log">) {
  return { rootOf: (tree: string) => cloneRootOf(tree, deps.execAsync), ensure: (root: string) => ensureTrusted(root, deps), log: deps.log };
}

/**
 * Makes Codex trust `root`, when `root` is one of the host file's repositories. A root that is not is never written. An entry that exists, trusted or not, is left exactly as it is (an explicit
 * `untrusted` is a person's choice) and the file is not rewritten. An absent entry is appended, the result parsed and checked, and only then written. A config that cannot be read or parsed, or
 * whose result fails the check, is a refusal, and nothing is written.
 * @param root the path of the review's repository root
 * @param seams the environment and the host file's checkouts
 */
export function ensureTrusted(root: string, seams: TrustSeams): Ensured {
  const canonical = canonicalPath(root);
  if (!isHostRepository(canonical, seams.clones)) return { kind: "not-host", root: canonical, reason: `${canonical} is not one of the repositories the host file names (\`clones\` in host.json), so Codex is not told to trust it` };
  const config = readTrustConfig(codexConfigFile(seams.env));
  if ("refusal" in config) return { kind: "refused", file: config.file, reason: config.refusal };
  const level = trustLevelOf(config.projects, canonical);
  if (level !== "absent") return { kind: "present", root: canonical, file: config.file, level };
  const appended = trustEntryAppended(config.text, canonical);
  const unsafe = unsafeAppend({ before: config.parsed, appended, root: canonical, file: config.file });
  if (unsafe !== null) return { kind: "refused", file: config.file, reason: unsafe };
  return writeTrustEntry({ file: config.file, text: appended, root: canonical });
}

/**
 * Replaces `file` with `text`, which trusts `root`: the host file's `added`, or the `refused` that names why the file could not be written.
 * @param entry the file to write, the text to write to it and the root that text trusts
 * @param entry.file the path of Codex's config file
 * @param entry.text the text that trusts the root
 * @param entry.root the canonical root the text trusts
 */
function writeTrustEntry({ file, text, root }: Readonly<{ file: string; text: string; root: string }>): Ensured {
  try {
    replaceFile(file, text);
    return { kind: "added", root, file };
  } catch (error) {
    return { kind: "refused", file, reason: `${file} could not be written (${(error as Error).message})` };
  }
}

/**
 * Why the text with the new entry is not safe to write, or null when it parses with the entry trusted and every other key as it was.
 * @param check the text with the entry added, and what it must keep
 * @param check.before the config as it parsed before the entry was added
 * @param check.appended the text with the new entry added
 * @param check.root the canonical root the entry trusts
 * @param check.file the path of Codex's config file
 */
function unsafeAppend({ before, appended, root, file }: Readonly<{ before: Readonly<Record<string, unknown>>; appended: string; root: string; file: string }>): string | null {
  const after = parseWithEntry(appended, file);
  if (typeof after === "string") return after;
  const projects = projectsOf(after, file);
  if ("refusal" in projects) return projects.refusal;
  if (trustLevelOf(projects.projects, root) !== "trusted") return `${file} would not read ${root} as trusted with the entry added`;
  const others = Object.fromEntries(Object.entries(projects.projects).filter(([key]) => key !== root));
  return isDeepStrictEqual(plain(others), plain(before.projects ?? {})) && isDeepStrictEqual(plain(withoutProjects(after)), plain(withoutProjects(before))) ? null : `${file} would change a key besides the new entry`;
}

/**
 * The `appended` text, written for `file`, with the new entry as it parses, or the reason it does not parse.
 * @param appended the text with the new entry added
 * @param file the path of Codex's config file
 */
function parseWithEntry(appended: string, file: string): Record<string, unknown> | string {
  try {
    return parse(appended);
  } catch (error) {
    return `${file} would not parse with the trust entry added (${(error as Error).message})`;
  }
}

/**
 * A copy of the parsed `config` without its `projects` table, which the trust entry is added to.
 * @param config the config as it parses
 */
function withoutProjects(config: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([key]) => key !== "projects"));
}

/**
 * A parsed value as plain data, so two parses compare by what they hold and not by the prototype `smol-toml` gives its tables: a date is its text.
 * @param value the parsed value
 */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (isTable(value)) return Object.fromEntries(Object.entries(value).map(([key, held]) => [key, plain(held)]));
  return typeof value === "object" && value !== null ? String(value) : value;
}

/**
 * Replaces `file` with `text`: written beside it, with the old file's mode, and renamed over it. A symlinked config is written through.
 * @param file the path of Codex's config file
 * @param text the text to write
 */
function replaceFile(file: string, text: string): void {
  const exists = existsSync(file);
  const target = exists ? realpathSync(file) : file;
  if (!exists) mkdirSync(dirname(file), { recursive: true, mode: PRIVATE_DIRECTORY });
  const mode = exists ? statSync(target).mode & PERMISSION_BITS : PRIVATE_FILE;
  const temporary = `${target}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { mode });
  chmodSync(temporary, mode);
  renameSync(temporary, target);
}

/**
 * The root of the clone a checkout belongs to, or null when git cannot say: the parent of `git rev-parse --git-common-dir`, which for a linked worktree is the main clone's `.git`. This is the root
 * Codex trusts for a worktree. A common dir that is not a `.git` (a bare repository) has no clone root. Asked through `execAsync`, so a reviewer's start does not hold the loop for it.
 * @param tree the path of the checkout to ask about
 * @param execAsync the async command runner that asks git
 */
export async function cloneRootOf(tree: string, execAsync: PluginDeps["execAsync"]): Promise<string | null> {
  const found = await execAsync("git", ["-C", tree, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const commonDir = found.status === 0 ? found.stdout.trim() : "";
  return basename(commonDir) === ".git" ? dirname(commonDir) : null;
}
