import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

/**
 * The folder, relative to a project's settings root, that holds its settings files (HEY-2). A project's settings may be kept apart from the
 * repository they point into: the host file's `projects[].settings` names that folder, and `projects[].checkout` the repository.
 */
export const SETTINGS_FOLDER = ".agent-org";

/** The project declaration's path under a settings root (`project-config.ts`'s `PROJECT_DECLARATION_PATH`), for a reader that must not import that module. */
export const DECLARATION_IN_SETTINGS = `${SETTINGS_FOLDER}/project.json`;

/** A project of a host file: its `id`, when it has one, and the root its settings are read from, which is its `settings` or else its `checkout`. */
export type SettingsRoot = Readonly<{ id: string | null; root: string }>;

/**
 * Each project of the host file text `hostText` that names a folder for its settings, for a reader that judges the file as it is on disk and not as
 * the loader accepts it. Text that does not parse as a host file names none.
 */
export function settingsRootsIn(hostText: string): SettingsRoot[] {
  try {
    const { projects = [] } = JSON.parse(hostText) as { projects?: Array<{ id?: unknown; settings?: unknown; checkout?: unknown }> };
    return projects.flatMap(({ id, settings, checkout }) => {
      const root = settings ?? checkout;
      return typeof root === "string" ? [{ id: typeof id === "string" ? id : null, root }] : [];
    });
  } catch {
    return [];
  }
}

type HostRead = { env?: Record<string, string | undefined>; read?: (path: string) => string; };
/** A project's two folders: `checkout`, the repository, and `settings`, the root of its `.agent-org/` (the same folder unless they are kept apart). */
export type DeclaredFolders = { checkout: string; settings: string; };

/** The folder of `folders` that `relative`, a path a project names, is in: the settings root for a settings file, the checkout for a file of the repository. */
export function folderOf(relative: string, folders: Readonly<DeclaredFolders>): string {
  return isSettingsPath(relative) ? folders.settings : folders.checkout;
}

/** Does `relative` name a settings file (its first part is `.agent-org`), and not a file of the repository? An absolute path names neither. */
export function isSettingsPath(relative: string): boolean {
  if (isAbsolute(relative)) return false;
  return relative.split(/[/\\]/).find((part) => part !== "" && part !== ".") === SETTINGS_FOLDER;
}

/**
 * What a reader that needs a project is refused with on a ticket-only host (HEY-149): a host file with a `tickets` block, no `primary` and no projects resolves the project root to `""`, and a path joined
 * onto `""` is relative to the working directory, so a reader would take the cwd's `.agent-org/` for the project's. `what` names what was asked for.
 */
export class TicketOnlyHostRefusal extends Error {
  override name = "TicketOnlyHostRefusal";
  readonly what: string;
  constructor(what: string, hostFile: string) {
    super(`${hostFile}: REFUSED: ${what} needs a project, and this is a ticket-only host: its host file has a \`tickets\` block and names no \`primary\` and no projects. `
      + "Run this command on a host whose host file names a `primary` project.");
    this.what = what;
  }
}

/**
 * Throws a {@link TicketOnlyHostRefusal} for a `gh` call that is aimed at no repository (`aimedAt` is `undefined`: it runs in the working directory, which is the project's own checkout) when the project's repository
 * `projectRepo` is blank, as a ticket-only host's is: the call would read the repository of whatever directory the command was started in.
 * @param aimedAt the repository the call is aimed at, or `undefined` for none
 * @param projectRepo the project's declared repository
 * @param env the environment whose `ATOMAUT_HOST` the refusal names
 */
export function projectRepositoryOrRefuse(aimedAt: string | undefined, projectRepo: string, env: Readonly<Record<string, string | undefined>> = process.env): void {
  if (aimedAt === undefined) projectRootOrRefuse(projectRepo, "a `gh` call about the project's own repository", env);
}

/**
 * `root` unchanged when it names a project, and a {@link TicketOnlyHostRefusal} when it is blank (a ticket-only host resolves its project root to `""`). The one refusal every reader that turns a root into a path or a
 * process shares, so a blank root is never read as "the directory I am in". `env` names the host file the refusal cites.
 * @param root the project root a reader was handed
 * @param what what the reader needs it for, as the refusal says it
 * @param env the environment whose `ATOMAUT_HOST` the refusal names
 */
export function projectRootOrRefuse(root: string, what: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  if (root !== "") return root;
  throw new TicketOnlyHostRefusal(what, env.ATOMAUT_HOST || "$ATOMAUT_HOST");
}

/**
 * The settings root of the project checked out at `root`, for a reader that is handed a directory (a `--root=` flag, the working directory, the
 * checkout a caller holds) and must not import `project-config.ts`, which resolves the project when it loads: the messaging readers are leaves, so a
 * command that imports them loads outside a configured host. It is the `settings` of the project in the host file `ATOMAUT_HOST` of `env` names whose
 * `checkout` is `root`, or `root` itself when the host file names none for it, when no host file is set, or when it cannot be read (the reader then
 * fails on the declaration it looks for, naming that path, as it did before). `read` reads the host file. Nothing is guessed: only a host file that
 * declares this checkout's settings moves the answer. This module imports `node:fs` and `node:path` only.
 */
export function settingsRootOf(root: string, { env: environment = process.env, read = (path) => readFileSync(path, "utf8") }: HostRead = {}): string {
  projectRootOrRefuse(root, "the project's settings (.agent-org/project.json)", environment);
  const hostPath = environment.ATOMAUT_HOST;
  const declared = hostPath === undefined || hostPath === "" ? [] : declaredFolders(hostPath, read);
  return declared.find((project) => resolve(project.checkout) === resolve(root))?.settings ?? root;
}

/** The projects of the host file at `hostPath` (read with `read`) that name both a `checkout` and an absolute `settings`; none when it cannot be read. */
function declaredFolders(hostPath: string, read: (path: string) => string): DeclaredFolders[] {
  try {
    return foldersIn(JSON.parse(read(hostPath)));
  } catch {
    return [];
  }
}

/** The `projects` of the parsed host file `host` that name both a `checkout` and an absolute `settings`. */
function foldersIn(host: unknown): DeclaredFolders[] {
  const projects: unknown[] = isRecord(host) && Array.isArray(host.projects) ? host.projects : [];
  return projects.filter((project): project is DeclaredFolders => isRecord(project)
    && typeof project.checkout === "string" && typeof project.settings === "string" && isAbsolute(project.settings));
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
