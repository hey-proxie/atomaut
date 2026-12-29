// @ts-check
/**
 * The one reader of a project's declaration, `.agent-org/project.json` (ADR 0040), and the only module that reads it.
 * There is deliberately no `DEFAULT_*` constant in this file, and none may be added.
 * It imports only `node:fs` and `node:path`, because `scripts/repo-identity.mjs` imports it and 31 files of this package import that one, so anything heavier is paid by every one of them.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { folderOf, projectRootOrRefuse } from "../lib/state-files/settings-root.ts";
import { undeclaredInstalledRefusal, unresolvedCheckoutRefusal } from "../project-config/checkout-refusals.ts";
import { isObject, ProjectDeclarationRefusal } from "../project-config/declaration-field-reads.ts";
import { HOST_ENV, parseProjectDeclaration, PROJECT_DECLARATION_PATH } from "../project-config/declaration-parsing.ts";
import { oneFolder, primaryEntryFolders } from "../project-config/host-primary-reading.ts";
import { TICKET_ONLY_DECLARATION } from "../project-config/ticket-only-declaration.ts";
import { hasBareShape, hasTicketOnlyShape, TICKET_ONLY_CHECKOUT } from "../ticket-mode/settings/ticket-only-shape.ts";
import type { CodeRepository, DeclarationSubstitution, ExitStatusError, HomeDeclarationCache, HomeProject, HomeWhere, HostShape, ProjectDeclaration } from "./project-config.types.ts";
export { SETTINGS_FOLDER } from "../lib/state-files/settings-root.ts";
export { ProjectDeclarationRefusal } from "../project-config/declaration-field-reads.ts";
export { HOST_ENV, parseProjectDeclaration, PROJECT_DECLARATION_PATH, SUPPORTED_SCHEMA } from "../project-config/declaration-parsing.ts";
export type { DoraRelease, DoraRepository } from "../project-config/dora-reading.types.ts";
export { oneFolder } from "../project-config/host-primary-reading.ts";
export type { LeakPattern } from "../project-config/leak-pattern-reading.types.ts";
export type { RouteName } from "../project-config/routing-reading.ts";
export { ABSENT_ROUTING, FALLBACK_ROUTES, ROUTES } from "../project-config/routing-reading.ts";
export type { RouteGuidance, RoutingDeclaration, RoutingQuestion } from "../project-config/routing-reading.types.ts";
/** The name other projects import {@link toolRepositoryIn} by. */
export { toolRepositoryIn as toolRepoIn } from "../project-config/tool-repository.ts";
export { toolRepositoryIn } from "../project-config/tool-repository.ts";
export { TICKET_ONLY_CHECKOUT } from "../ticket-mode/settings/ticket-only-shape.ts";
export type { CodeRepository, HomeProject, HomeWhere, ProjectDeclaration, Tracker } from "./project-config.types.ts";

/**
 * Is the tool running from a package manager's `node_modules`? That is the INSTALLED layout (`pnpm add -D github:a11ign/agent-org#...`), and the
 * only one whose directory says nothing about the project: pnpm links the package from a store path
 * (`<project>/node_modules/.pnpm/agent-org@<hash>/node_modules/agent-org/src`), so `src` up three is a directory inside the store. Read off the
 * path and not off a flag, because a flag is one more thing a unit could forget to set.
 * @param toolDirectory the directory the tool's modules are in @returns {boolean}
 */
const isInstalled = (toolDirectory: string): boolean => toolDirectory.split(sep).includes("node_modules");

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
/**
 * `resolveHomeCheckout`'s rule, answering both folders. The settings root is the host file's `projects[].settings` when the primary project names
 * one, and its checkout otherwise, so a settings folder inside the repository keeps working as it always has. A test names `env`, `toolDir`, `beside`
 * and `cwd`; each defaults to this process's.
 * @param where the values to resolve against, each defaulting to this process's
 */
export function resolveHomeProject(where: HomeWhere = {}): HomeProject {
  const { env: environment = process.env, toolDir: toolDirectory = dirname(fileURLToPath(import.meta.url)), beside = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.."), cwd = process.cwd() } = where;
  const host = environment[HOST_ENV];
  if (host !== undefined && host !== "") return hostProject(host);
  if (isInstalled(toolDirectory)) return oneFolder(installedProject(cwd));
  if (existsSync(join(beside, PROJECT_DECLARATION_PATH))) return oneFolder(beside);
  const top = gitToplevel(cwd);
  if (top !== null && existsSync(join(top, PROJECT_DECLARATION_PATH))) return oneFolder(top);
  throw unresolvedCheckoutRefusal({ host, beside, cwd, named: hostDeclaringClone(cwd) });
}

function hostProject(host: string): HomeProject {
  if (isTicketOnlyHost(host) || isHostFileShaped(host, hasBareShape)) return oneFolder(TICKET_ONLY_CHECKOUT);
  return primaryProject(host);
}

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
    if (doesDeclareClone(clonesOf(path), clone)) return path;
  }
  return null;
}

function cloneDirectory(cwd: string): string | null {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] }).trim();
    return dirname(resolve(cwd, common));
  } catch {
    return null;
  }
}

function siblingNames(clone: string): string[] | null {
  try {
    return readdirSync(dirname(clone)).toSorted(compareCodeUnits);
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

function doesDeclareClone(clones: unknown, clone: string): boolean {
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
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    if (isNotARepository(error)) return null;
    throw new ProjectDeclarationRefusal({ field: "(cwd)", reason: `\`git rev-parse --show-toplevel\` could not run in \`${cwd}\``, source: "the tool's checkout resolution", options: { cause: error } });
  }
}

function isNotARepository(cause: unknown): boolean {
  return Error.isError(cause) && (cause as ExitStatusError).status === NOT_A_REPOSITORY_STATUS;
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
  throw undeclaredInstalledRefusal(cwd, top);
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

/** Whether the host file at `hostPath` parses and has the shape `isShaped` tests for. An unreadable file answers `false`. */
function isHostFileShaped(hostPath: string, isShaped: HostShape): boolean {
  try {
    return isShaped(JSON.parse(readFileSync(hostPath, "utf8")));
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
  } catch (error) {
    const isUnreadable = Error.isError(error) && "code" in error;
    throw new ProjectDeclarationRefusal({ field: HOST_ENV, reason: isUnreadable ? "the host file cannot be read" : "the host file is not valid JSON", source: hostPath, options: { cause: error } });
  }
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
  return project.settings === project.checkout || isAbsolute(relative) ? relative : join(project.settings, relative);
}

const homeCache: HomeDeclarationCache = {};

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

const substitution: DeclarationSubstitution = { declaration: null };

/** Puts `declaration` where {@link homeProjectDeclaration} answers it, for a test that runs a command over another project in this process; `null` puts the read one back. */
export function substituteProjectDeclaration(declaration: Readonly<ProjectDeclaration> | null): void {
  substitution.declaration = declaration;
}

/** The declaration of the project this tool is running in, read once. @returns {Readonly<ProjectDeclaration>} */
export function homeProjectDeclaration(): Readonly<ProjectDeclaration> {
  if (substitution.declaration !== null) return substitution.declaration;
  if (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT) return TICKET_ONLY_DECLARATION;
  homeCache.declaration ??= readProjectDeclaration(HOME_SETTINGS);
  return homeCache.declaration;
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
  } catch (error) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "the declaration cannot be read", source: path, options: { cause: error } });
  }
}
