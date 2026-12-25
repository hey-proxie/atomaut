// @ts-check
/**
 * The one reader of a project's declaration, `.agent-org/project.json` (ADR 0040), and the only module that reads it.
 * There is deliberately no `DEFAULT_*` constant in this file, and none may be added.
 * It imports only `node:fs` and `node:path`, because `scripts/repo-identity.mjs` imports it and 31 files of this package import that one, so anything heavier is paid by every one of them.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { folderOf, projectRootOrRefuse } from "../lib/settings-root.ts";
import { hasBareShape, hasTicketOnlyShape, TICKET_ONLY_CHECKOUT } from "../ticket-mode/settings/ticket-only-shape.ts";
import { ProjectDeclarationRefusal, checkRepo, describe, isObject, requiredField, requiredString } from "../project-config/declaration-field-reads.ts";
import { readDora } from "../project-config/dora-reading.ts";
import type { DoraRepository } from "../project-config/dora-reading.ts";
import { ABSENT_ROUTING, readRouting } from "../project-config/routing-reading.ts";
import { readLeakPatterns } from "../project-config/leak-pattern-reading.ts";
import type { LeakPattern } from "../project-config/leak-pattern-reading.ts";
import type { RoutingDeclaration } from "../project-config/routing-reading.ts";
export { ProjectDeclarationRefusal } from "../project-config/declaration-field-reads.ts";
export type { DoraRelease, DoraRepository } from "../project-config/dora-reading.ts";
export { ABSENT_ROUTING, FALLBACK_ROUTES, ROUTES } from "../project-config/routing-reading.ts";
export type { RouteGuidance, RouteName, RoutingDeclaration, RoutingQuestion } from "../project-config/routing-reading.ts";
export type { LeakPattern } from "../project-config/leak-pattern-reading.ts";

export { SETTINGS_FOLDER } from "../lib/settings-root.ts";

export const PROJECT_DECLARATION_PATH = ".agent-org/project.json";

/** The only `schema` this reader understands. An unknown one REFUSES: it is the one version coupling (ADR 0040, decision 3). */
export const SUPPORTED_SCHEMA = 1;

const KEY_PATTERN = /^[a-z0-9-]*$/;
const ENDS_IN_DIGITS = /-\d+$/;

export type CodeRepository = { key: string, repo: string };
export type Tracker = { key: string, repo: string, board: { owner: string, number: number } };

export type ProjectDeclaration = { schema: number, tracker: Tracker[], code: CodeRepository[], leakPatterns: LeakPattern[], dora: DoraRepository[], offerMilestones: string[], routing: RoutingDeclaration, repo: string, boardOwner: string, boardNumber: number };

/**
 * The variable that names the host file. `host-config.ts` owns it (`HOST_CONFIG_ENV`) and imports THIS module, so this one
 * cannot import it back: the name is written here too, and `standalone-candidate.test.ts` pins that the two agree.
 */
export const HOST_ENV = "ATOMAUT_HOST";

export { TICKET_ONLY_CHECKOUT };

/**
 * The declaration a ticket-only run reads: one blank tracker and one blank repository, and no leak patterns of its own. Modules the row path owns read
 * `tracker[0]` and `code[0]` when they load, so an empty list would stop `pr:open` before it ran. Nothing a ticket worker does reads those blanks:
 * the ticket checks name the ticket's own repository, and a row's reads are skipped (A11-74).
 */
const TICKET_ONLY_DECLARATION: Readonly<ProjectDeclaration> = Object.freeze({
  schema: SUPPORTED_SCHEMA, tracker: [{ key: "", repo: "", board: { owner: "", number: 0 } }], code: [{ key: "", repo: "" }], leakPatterns: [], dora: [],
  offerMilestones: [], routing: ABSENT_ROUTING, repo: "", boardOwner: "", boardNumber: 0,
});

/**
 * Is the tool running from a package manager's `node_modules`? That is the INSTALLED layout (`pnpm add -D github:a11ign/agent-org#...`), and the
 * only one whose directory says nothing about the project: pnpm links the package from a store path
 * (`<project>/node_modules/.pnpm/agent-org@<hash>/node_modules/agent-org/src`), so `src` up three is a directory inside the store. Read off the
 * path and not off a flag, because a flag is one more thing a unit could forget to set.
 * @param toolDir the directory the tool's modules are in @returns {boolean}
 */
const isInstalled = (toolDir: string): boolean => toolDir.split(sep).includes("node_modules");

const NOT_A_REPOSITORY_STATUS = 128;

/** The host declaration's path inside a checkout. `host-config.ts` imports this module, so it cannot be imported back; the project-config test pins this to `host-config.ts`'s `HOST_DECLARATION_PATH`. */
export const HOST_DECLARATION = ".agent-org/host.json";

/**
 * The checkout the tool serves, by LAYOUT. `$ATOMAUT_HOST` set (and non-empty, as `hostConfigPath` reads it) wins in every layout and names the
 * host file; the answer is its primary project's checkout (ADR 0040, decision 3). Unset, the layout decides:
 *   - INSTALLED (`node_modules` in the tool's path; the project's own `pnpm add -D`): the git repository the command is run in (#3068). It must
 *     hold the declaration, or the refusal names the file and the directory looked in.
 *   - MONOREPO (`packages/agent-org/src`): `src` up three, `beside`, which is the product's tree.
 *   - STANDALONE (the tool's own checkout): the same `beside`, which is the home directory and holds no declaration. Then the repository the
 *     command is run in, IF it holds the declaration (#3532: the installed layout's rule, #3068, given to this layout, so `atomaut <cmd>` from
 *     a linked worktree serves that worktree as `pnpm run <alias>` did). Otherwise it REFUSES naming the variable (#3039, measured 2026-10-02
 *     15:23Z to about 17:40Z: 63 ticks died on `ENOENT: open '<home>/.agent-org/project.json'`, a file nobody wrote, with the variable that was
 *     missing nowhere in the message). The same rule the set-but-unusable case already keeps (chairman, 2026-09-24: no fallback): only a
 *     repository that HOLDS the declaration answers, and nothing is guessed from where the tool sits.
 * `packaging/installed-layout.e2e.test.ts` carries one table: which layout answers what. `where` is `resolveHomeProject`'s, and the answer is that project's checkout.
 */
export function resolveHomeCheckout(where: HomeWhere = {}): string {
  return resolveHomeProject(where).checkout;
}

/**
 * The two folders of the project the tool serves (HEY-2): `checkout`, the repository its work is done in, and `settings`, the root its `.agent-org/`
 * settings are read from. They are one folder unless the host file's primary project names `settings` apart from its `checkout` (settings kept on
 * the person's machine, `~/.atomaut/projects/<id>/` by convention); every layout without a host file has one folder, as before.
 */
export type HomeProject = { checkout: string, settings: string };

/** Where `resolveHomeProject` looks: each field defaults to this process's own. */
export type HomeWhere = { env?: Record<string, string | undefined>; toolDir?: string; beside?: string; cwd?: string; };

/**
 * `resolveHomeCheckout`'s rule, answering both folders. The settings root is the host file's `projects[].settings` when the primary project names
 * one, and its checkout otherwise, so a settings folder inside the repository keeps working as it always has. A test names `env`, `toolDir`, `beside`
 * and `cwd`; each defaults to this process's.
 * @param where the values to resolve against, each defaulting to this process's
 */
export function resolveHomeProject(where: HomeWhere = {}): HomeProject {
  const { env = process.env, toolDir = dirname(fileURLToPath(import.meta.url)), beside = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.."), cwd = process.cwd() } = where;
  const host = env[HOST_ENV];
  if (host !== undefined && host !== "") return hostProject(host);
  if (isInstalled(toolDir)) return oneFolder(installedProject(cwd));
  if (existsSync(join(beside, PROJECT_DECLARATION_PATH))) return oneFolder(beside);
  const top = gitToplevel(cwd);
  if (top !== null && existsSync(join(top, PROJECT_DECLARATION_PATH))) return oneFolder(top);
  throw unresolvedCheckoutRefusal(host, beside, cwd);
}

function hostProject(host: string): HomeProject {
  if (isTicketOnlyHost(host) || isHostFileShaped(host, hasBareShape)) return oneFolder(TICKET_ONLY_CHECKOUT);
  return primaryProject(host);
}

function unresolvedCheckoutRefusal(host: string | undefined, beside: string, cwd: string): ProjectDeclarationRefusal {
  const named = hostDeclaringClone(cwd);
  return new ProjectDeclarationRefusal({ field: HOST_ENV, reason: `it is ${host === undefined ? "unset" : "empty"}, and the checkout it would have guessed, \`${beside}\`, holds no \`${PROJECT_DECLARATION_PATH}\``
    + ` (the tool is not inside a project, and \`${cwd}\` is not inside a repository that holds one).`
    + " Set it in the unit (`Environment=ATOMAUT_HOST=<checkout>/.agent-org/host.json`, which `host:install` writes), or in the shell that runs the tool"
    + (named === null ? "" : ` (this repository is a clone that the host declaration \`${named}\` names in its \`clones\`, so set \`${HOST_ENV}=${named}\`)`), source: "the tool's checkout resolution" });
}


/** A project whose settings sit inside its `checkout`, as every project's did before HEY-2. */
export const oneFolder = (checkout: string): HomeProject => ({ checkout, settings: checkout });

/**
 * The host declaration whose `clones` map names THIS repository's checkout, or `null` (#1433). It is read only to NAME the file: nothing is resolved from
 * it, so the refusal stays a refusal and no project is defaulted. The checkout is the repository's main clone, which a linked worktree's git common
 * directory names; the declarations are the `.agent-org/host.json` files beside that clone (the layout the tool serves). A file that cannot be read, or
 * that names no clone of this one, is skipped, so an absent answer is a refusal without the hint and never a guess.
 * @param cwd @returns {string | null}
 */
function hostDeclaringClone(cwd: string): string | null {
  const clone = cloneDirectory(cwd);
  if (clone === null) return null;
  const siblings = siblingNames(clone);
  if (siblings === null) return null;
  for (const name of siblings) {
    const path = join(dirname(clone), name, HOST_DECLARATION);
    if (declaresClone(clonesOf(path), clone)) return path;
  }
  return null;
}

function cloneDirectory(cwd: string): string | null {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
    return dirname(resolve(cwd, common));
  } catch {
    return null;
  }
}

function siblingNames(clone: string): string[] | null {
  try {
    return readdirSync(dirname(clone)).sort();
  } catch {
    return null;
  }
}

function clonesOf(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")).clones;
  } catch {
    return undefined;
  }
}

function declaresClone(clones: unknown, clone: string): boolean {
  return isObject(clones) && Object.values(clones).some((path) => typeof path === "string" && resolve(path) === clone);
}
/**
 * The root of the git repository `cwd` is inside, or `null` when it is inside none. `git` exits 128 for "not a repository", and that is an
 * ANSWER; anything else (git absent, a signal) is a failure and is rethrown with its cause. `GIT_*` is stripped so a hook's exported `GIT_DIR`
 * cannot make the answer be somebody else's checkout.
 * @param cwd @returns {string | null}
 */
function gitToplevel(cwd: string): string | null {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (cause) {
    if (isNotARepository(cause)) return null;
    throw new ProjectDeclarationRefusal({ field: "(cwd)", reason: `\`git rev-parse --show-toplevel\` could not run in \`${cwd}\``, source: "the tool's checkout resolution", options: { cause } });
  }
}

function isNotARepository(cause: unknown): boolean {
  return cause instanceof Error && (cause as { status?: number }).status === NOT_A_REPOSITORY_STATUS;
}

/**
 * The project of an INSTALLED tool: the repository the command is run in. Nothing is guessed from where the tool sits, and a directory
 * with no declaration is REFUSED naming the file and where it was looked for.
 * @param cwd @returns {string}
 */
function installedProject(cwd: string): string {
  const top = gitToplevel(cwd);
  const looked = top ?? cwd;
  if (existsSync(join(looked, PROJECT_DECLARATION_PATH))) return looked;
  const where = top === null ? `\`${cwd}\`, which is not inside a git repository` : `\`${top}\`, the git repository \`${cwd}\` is in`;
  throw new ProjectDeclarationRefusal({ field: PROJECT_DECLARATION_PATH, reason: `the tool is installed, so the project is the repository it is run in, and ${where}, holds no \`${PROJECT_DECLARATION_PATH}\``
    + " (declare the project there, or set `ATOMAUT_HOST` to a host file whose primary is the project)", source: "the tool's checkout resolution" });
}

/**
 * Is the host file a ticket-only host's? A machine that runs only the ticket board keeps `clones` and `tickets` in its host file, with no project,
 * board or tracker rows: a `tickets` block, no `primary`, and no projects (`projects` absent or empty). The file's shape alone decides, in every run
 * and every command (HEY-101): `update`'s host install step and `messaging:listen` are no ticket run, and are as valid on this host as `ticket:*`.
 * A file that names a `primary`, or names projects without one (a row-mode file that lost its `primary`), still resolves its primary checkout and
 * refuses as before. An unreadable file answers `false` here, and the primary project's reader refuses it, naming the file.
 * @param hostPath @returns {boolean}
 */
export function isTicketOnlyHost(hostPath: string): boolean {
  return isHostFileShaped(hostPath, hasTicketOnlyShape);
}

/** Whether the host file at `hostPath` parses and has the `shape`. An unreadable file answers `false`. */
function isHostFileShaped(hostPath: string, shape: (host: unknown) => boolean): boolean {
  try {
    return shape(JSON.parse(readFileSync(hostPath, "utf8")));
  } catch (error) {
    void error;
    return false;
  }
}

/**
 * The `checkout` and `settings` of the host file's `primary` project. Read here, minimally, and not through `host-config.ts` (a cycle, and
 * that reader checks far more than a checkout needs). EVERY failure REFUSES naming the host file and what is wrong: a host
 * file that is set and unusable is never answered with the directory three levels up (chairman, 2026-09-24: no fallback).
 * `settings` is optional (absent is the checkout), and a present one must be an absolute path, as `checkout` must. `hostPath` is the host file.
 */
function primaryProject(hostPath: string): HomeProject {
  return primaryEntryFolders(readHostFile(hostPath), hostPath);
}

function readHostFile(hostPath: string): unknown {
  try {
    return JSON.parse(readFileSync(hostPath, "utf8"));
  } catch (cause) {
    const unreadable = cause instanceof Error && "code" in cause;
    throw new ProjectDeclarationRefusal({ field: HOST_ENV, reason: unreadable ? "the host file cannot be read" : "the host file is not valid JSON", source: hostPath, options: { cause } });
  }
}

/** The two folders the primary entry of the parsed host file `host` names, each refused by field name when it is not an absolute path; `hostPath` is the file's path, for the refusal. */
function primaryEntryFolders(host: unknown, hostPath: string): HomeProject {
  if (!isObject(host)) throw new ProjectDeclarationRefusal({ field: "primary", reason: `the host file must be a JSON object, not ${describe(host)}`, source: hostPath });
  const primary = requiredString({ holder: host, name: "primary", path: "", source: hostPath });
  const entry = primaryEntryOf(host, primary, hostPath);
  const checkout = requiredString({ holder: entry, name: "checkout", path: `projects[${primary}].`, source: hostPath });
  if (!isAbsolute(checkout)) throw new ProjectDeclarationRefusal({ field: "checkout", reason: `it must be an absolute path, not ${JSON.stringify(checkout)}`, source: hostPath });
  if (!Object.hasOwn(entry, "settings")) return oneFolder(checkout);
  const settings = requiredString({ holder: entry, name: "settings", path: `projects[${primary}].`, source: hostPath });
  if (!isAbsolute(settings)) throw new ProjectDeclarationRefusal({ field: "settings", reason: `it must be an absolute path, not ${JSON.stringify(settings)}`, source: hostPath });
  return { checkout, settings };
}

function primaryEntryOf(host: Record<string, unknown>, primary: string, hostPath: string): Record<string, unknown> {
  const projects = Array.isArray(host.projects) ? host.projects : [];
  const entry = projects.find((project) => isObject(project) && project.id === primary);
  if (!isObject(entry)) throw new ProjectDeclarationRefusal({ field: "primary", reason: `\`${primary}\` is not one of \`projects\``, source: hostPath });
  return entry;
}

/** The project this process serves, resolved once at import (see `resolveHomeProject`). */
export const HOME_PROJECT: Readonly<HomeProject> = Object.freeze(resolveHomeProject());
/** The checkout this process serves: the repository its work, its git and its repository files are in. */
export const HOME_CHECKOUT = HOME_PROJECT.checkout;
/** The root this process reads the project's settings (`.agent-org/`) from: `HOME_CHECKOUT` unless the host file names `projects[].settings`. */
export const HOME_SETTINGS = HOME_PROJECT.settings;

/**
 * Where a path a project names is (HEY-2): one under `.agent-org/` is a settings file and is in the settings root; any other relative path names a file of
 * the repository and is in the checkout. An absolute path is itself. `relative` is the path as the project names it, and `project` the two folders (this process's by default).
 */
export function projectPath(relative: string, project: Readonly<HomeProject> = HOME_PROJECT): string {
  if (isAbsolute(relative)) return relative;
  return join(folderOf(relative, project), relative);
}

/**
 * A settings file (a role brief, a roster's `brief`) as a process working in the checkout names it in a prompt or an order: `relative`, which is
 * relative to the settings root, unchanged while the settings are inside the checkout, as it always was, and absolute when they are kept apart from
 * it (HEY-2), since no checkout and no worktree of it holds them. `project` is the two folders (this process's by default).
 */
export function settingsFileFromCheckout(relative: string, project: Readonly<HomeProject> = HOME_PROJECT): string {
  return project.settings !== project.checkout && !isAbsolute(relative) ? join(project.settings, relative) : relative;
}

let homeProject: Readonly<ProjectDeclaration> | undefined;

/**
 * The code repositories the project declares, or none when its declaration cannot be read: a reader that only adds a second way to find a clone (A11-292) is then left with the first, the key, as it
 * was before. @returns {readonly CodeRepository[]}
 */
export function declaredCodeOrNone(): readonly CodeRepository[] {
  try {
    return homeProjectDeclaration().code;
  } catch {
    return [];
  }
}

/**
 * The tool's own repository as `entries` (a declaration's `tracker` or `code` list) declare it under the key `agent-org`, or null when they do not: a project without that entry, or a ticket-only run, whose one
 * entry is blank (HEY-8). A caller does nothing with null, and never puts another project's repository in its place. The list is an argument, so an operation given a declaration reads that one and no other.
 */
export function toolRepoIn(entries: readonly { key: string; repo: string }[]): string | null {
  const repo = entries.find((entry) => entry.key === "agent-org")?.repo;
  return repo === undefined || repo === "" ? null : repo;
}

let substituted: Readonly<ProjectDeclaration> | null = null;

/** Puts `declaration` where {@link homeProjectDeclaration} answers it, for a test that runs a command over another project in this process; `null` puts the read one back. */
export function substituteProjectDeclaration(declaration: Readonly<ProjectDeclaration> | null): void {
  substituted = declaration;
}

/** The declaration of the project this tool is running in, read once. @returns {Readonly<ProjectDeclaration>} */
export function homeProjectDeclaration(): Readonly<ProjectDeclaration> {
  if (substituted !== null) return substituted;
  if (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT) return TICKET_ONLY_DECLARATION;
  homeProject ??= readProjectDeclaration(HOME_SETTINGS);
  return homeProject;
}

/**
 * Read the declaration of the project whose settings root is `root`. An absent file is REFUSED naming the path; it is never
 * answered with a project the caller did not declare. A default would serve another project's repository with no error.
 * @param root @returns {Readonly<ProjectDeclaration>}
 */
export function readProjectDeclaration(root: string): Readonly<ProjectDeclaration> {
  const path = join(projectRootOrRefuse(root, "the project declaration (.agent-org/project.json)"), PROJECT_DECLARATION_PATH);
  return parseProjectDeclaration(readDeclarationText(path), path);
}

function readDeclarationText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (cause) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "the declaration cannot be read", source: path, options: { cause } });
  }
}

/**
 * Parse one declaration's text. PURE: no file is read, so a test drives every refusal with a string.
 * The FIRST tracker and the FIRST code repository are the project's own (decision 2: the empty key belongs to the primary
 * project's first of each), so `repo`, `boardOwner` and `boardNumber` are those entries' values.
 * @param text the declaration's JSON text
 * @param source what to call it in a refusal, the file's path by default
 */
export function parseProjectDeclaration(text: string, source: string = PROJECT_DECLARATION_PATH): Readonly<ProjectDeclaration> {
  const parsed = parseDeclarationJson(text, source);
  if (!isObject(parsed)) throw new ProjectDeclarationRefusal({ field: "(file)", reason: `it must be a JSON object, not ${describe(parsed)}`, source: source });
  const schema = requiredField({ holder: parsed, name: "schema", path: "", source });
  if (schema !== SUPPORTED_SCHEMA) {
    throw new ProjectDeclarationRefusal({ field: "schema", reason: `${JSON.stringify(schema)} is not a schema this reader knows (${SUPPORTED_SCHEMA})`, source: source });
  }
  const tracker = readList({ declaration: parsed, listName: "tracker", source, readEntry: (entry, at) => readTracker(entry, at, source) });
  const code = readList({ declaration: parsed, listName: "code", source, readEntry: (entry, at) => readCode(entry, at, source) });
  return declarationFrom({ parsed, source, tracker, code });
}

function declarationFrom({ parsed, source, tracker, code }: { parsed: Record<string, unknown>, source: string, tracker: Tracker[], code: CodeRepository[] }): Readonly<ProjectDeclaration> {
  return Object.freeze({
    schema: SUPPORTED_SCHEMA,
    tracker,
    code,
    leakPatterns: readLeakPatterns(parsed, source),
    dora: readDora(parsed, source),
    offerMilestones: readOfferMilestones(parsed, source),
    routing: readRouting(parsed, source),
    ...primaryFieldsOf(tracker, code),
  });
}

function primaryFieldsOf(tracker: Tracker[], code: CodeRepository[]) {
  return { repo: code[0].repo, boardOwner: tracker[0].board.owner, boardNumber: tracker[0].board.number };
}

function parseDeclarationJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "it is not valid JSON", source: source, options: { cause } });
  }
}

/**
 * The entries of one list, each read by `readEntry`, with every key checked and unique WITHIN the list. (A tracker and a
 * code repository may share a key -- a11ign's are both empty -- because they are different lists of different things.)
 * @template T
 * @param options the list to read, and how each entry is read
 * @param options.declaration the Record
 * @param options.listName the name of the list read from the declaration
 * @param options.source what to call the declaration in a refusal
 * @param options.readEntry reads one entry, given where it sits in the declaration
 * @returns
 */
function readList<T>({ declaration, listName, source, readEntry }: { declaration: Record<string, unknown>, listName: string, source: string, readEntry: (entry: Record<string, unknown>, at: string) => T & { key: string; } }): Array<T & { key: string; }> {
  const list = requiredField({ holder: declaration, name: listName, path: "", source });
  if (!Array.isArray(list)) throw new ProjectDeclarationRefusal({ field: listName, reason: `it must be a list, not ${describe(list)}`, source: source });
  if (list.length === 0) throw new ProjectDeclarationRefusal({ field: listName, reason: "it is empty; a project has at least one", source: source });
  const seen: Set<string> = new Set();
  return list.map((entry, index) => readListEntry({ entry, index, listName, source, readEntry, seen }));
}

function readListEntry<T>({ entry, index, listName, source, readEntry, seen }: { entry: unknown, index: number, listName: string, source: string, readEntry: (entry: Record<string, unknown>, at: string) => T & { key: string; }, seen: Set<string> }): T & { key: string; } {
  const at = `${listName}[${index}]`;
  if (!isObject(entry)) throw new ProjectDeclarationRefusal({ field: at, reason: `it must be an object, not ${describe(entry)}`, source: source });
  const read = readEntry(entry, at);
  checkKey(`${at}.key`, read.key, source);
  if (seen.has(read.key)) {
    const which = read.key === "" ? "the EMPTY key is declared twice" : `key \`${read.key}\` is declared twice`;
    throw new ProjectDeclarationRefusal({ field: `${at}.key`, reason: `${which} in \`${listName}\``, source: source });
  }
  seen.add(read.key);
  return read;
}

/**
 * Refuses a key outside `[a-z0-9-]` or one ending in `-<digits>`. A name is `<role>-<key>-<n>`, so a key ending in digits would let one name parse two ways (decision 2),
 * and refusing it where every key enters lets every later reader trust the key.
 * @param field the path of the key in the declaration, which a refusal names
 * @param key the key to check
 * @param source what to call the declaration in a refusal
 */
function checkKey(field: string, key: string, source: string) {
  if (!KEY_PATTERN.test(key)) {
    throw new ProjectDeclarationRefusal({ field: field, reason: `key \`${key}\` must be [a-z0-9-] or empty`, source: source });
  }
  if (ENDS_IN_DIGITS.test(key)) {
    throw new ProjectDeclarationRefusal({ field: field, reason: `key \`${key}\` ends in -<digits>, so a name built from it would parse two ways`, source: source });
  }
}

/**
 * @param entry the entry as the declaration wrote it
 * @param at where the entry sits in the declaration, such as `code[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 */
function readCode(entry: Record<string, unknown>, at: string, source: string) {
  const key = requiredString({ holder: entry, name: "key", path: `${at}.`, source });
  const repo = requiredString({ holder: entry, name: "repo", path: `${at}.`, source });
  checkRepo(`${at}.repo`, repo, source);
  return { key, repo };
}

/**
 * @param entry the entry as the declaration wrote it
 * @param at where the entry sits in the declaration, such as `tracker[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 */
function readTracker(entry: Record<string, unknown>, at: string, source: string) {
  const { key, repo } = readCode(entry, at, source);
  const board = requiredField({ holder: entry, name: "board", path: `${at}.`, source });
  if (!isObject(board)) throw new ProjectDeclarationRefusal({ field: `${at}.board`, reason: `it must be an object, not ${describe(board)}`, source: source });
  const owner = requiredString({ holder: board, name: "owner", path: `${at}.board.`, source });
  if (owner === "") throw new ProjectDeclarationRefusal({ field: `${at}.board.owner`, reason: "it is empty", source: source });
  const number = requiredField({ holder: board, name: "number", path: `${at}.board.`, source });
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) {
    throw new ProjectDeclarationRefusal({ field: `${at}.board.number`, reason: `it must be a positive integer, not ${JSON.stringify(number)}`, source: source });
  }
  return { key, repo, board: { owner, number } };
}

/**
 * #4524: THE CHAIRMAN'S MILESTONE RANKING for the gate's offer hierarchy, primary milestone first: each entry names a milestone by its number or its title
 * (a string either way, so a later tracker's project identifier fits the same list). An ABSENT field reads as an empty list, for the reason `leakPatterns` does: it
 * orders offers and answers no question about WHICH project this is, and with no ranking every row is in the same tier as before. A PRESENT field is held to the
 * rule of every other: a list of non-empty strings, none twice, since a milestone ranked twice has no single rank.
 * @param declaration the parsed declaration object
 * @param source what to call it in a refusal
 */
function readOfferMilestones(declaration: Record<string, unknown>, source: string): string[] {
  if (!Object.hasOwn(declaration, "offerMilestones")) return [];
  const list = declaration.offerMilestones;
  if (!Array.isArray(list)) throw new ProjectDeclarationRefusal({ field: "offerMilestones", reason: `it must be a list, not ${describe(list)}`, source: source });
  list.forEach((entry, index) => {
    if (typeof entry !== "string" || entry === "") throw new ProjectDeclarationRefusal({ field: `offerMilestones[${index}]`, reason: "it must be a non-empty string naming a milestone", source: source });
  });
  const repeated = list.find((entry, index) => list.indexOf(entry) !== index);
  if (repeated !== undefined) throw new ProjectDeclarationRefusal({ field: "offerMilestones", reason: `\`${repeated}\` is ranked twice`, source: source });
  return list;
}
