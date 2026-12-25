import { join } from "node:path";
import type { CodeHostRepositories, HostRepository } from "../../plugins/contracts/code-host.types.ts";
import type { OnboardOutput } from "./onboard-output.ts";

/** What finding the checkouts near a folder reads: the disk, and the code host's name for a remote. */
export type CheckoutReads = Readonly<{
  cwd: string;
  home: string;
  repositories: Pick<CodeHostRepositories, "repositoryOfRemote">;
  out: Pick<OnboardOutput, "note">;
  isDirectory: (path: string) => boolean;
  readFile: (path: string) => string;
  /** The names in a directory. THROWS when it cannot be read. */
  listDir: (path: string) => string[];
}>;

/** A main checkout the scan found and the repository its remote names. */
export type Checkout = Readonly<{ repository: HostRepository; path: string }>;

/** The picker's reads of the disk and the code host, and the `~` it writes paths with. */
export type Surroundings = Readonly<{
  /** `path` with the home folder as `~`. */
  shown(path: string): string;
  /** `path` with a leading `~` made the home folder. */
  expanded(path: string): string;
  /** The repository the main checkout at `path` is of, or null when it is not one, or its remotes name none on this host. */
  repositoryOf(path: string): HostRepository | null;
  /** The main checkouts in the folder and one level below it, and whether the folder could be read (when it could not, that is said and only the folder itself was looked at). */
  checkouts(): Readonly<{ found: Checkout[]; folderRead: boolean }>;
}>;

const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(["node_modules"]);

/**
 * The scan reads each main checkout's `.git/config` and asks the code host which repository its remote is, so it starts no process and needs no sign-in. A linked worktree shares its main checkout's remote, so it is skipped. An unreadable folder is said once, so it is not taken for an empty one.
 * @param deps the reads of the disk and the code host
 */
export function surroundingsOf(deps: CheckoutReads): Surroundings {
  const { cwd, home } = deps;
  const repositoryOf = repositoryReaderOf(deps);
  return {
    shown: (path) => (path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path),
    expanded: (path) => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path),
    repositoryOf,
    checkouts: () => checkoutsIn(cwd, deps, repositoryOf),
  };
}

function repositoryReaderOf(deps: CheckoutReads): (path: string) => HostRepository | null {
  const repositoryAt = new Map<string, HostRepository | null>();
  return (path) => {
    if (!repositoryAt.has(path)) repositoryAt.set(path, readCheckoutRepository(path, deps));
    return repositoryAt.get(path) ?? null;
  };
}

function readCheckoutRepository(path: string, deps: CheckoutReads): HostRepository | null {
  if (!deps.isDirectory(join(path, ".git"))) return null;
  const config = gitConfigOf(path, deps);
  if (config === null) return null;
  return remoteUrls(config).map((url) => deps.repositories.repositoryOfRemote(url)).find((repository) => repository !== null) ?? null;
}

function checkoutsIn(cwd: string, deps: CheckoutReads, repositoryOf: (path: string) => HostRepository | null): Readonly<{ found: Checkout[]; folderRead: boolean }> {
  const below = checkoutFoldersBelow(cwd, deps);
  const found = [cwd, ...(below ?? [])].flatMap((path) => {
    const repository = repositoryOf(path);
    return repository === null ? [] : [{ repository, path }];
  });
  return { found, folderRead: below !== null };
}

function checkoutFoldersBelow(cwd: string, deps: CheckoutReads): string[] | null {
  try {
    return deps.listDir(cwd).filter((name) => !name.startsWith(".") && !SKIPPED_FOLDERS.has(name)).sort().map((name) => join(cwd, name));
  } catch (error) {
    deps.out.note(`could not read ${cwd} (${(error as Error).message}), so the checkouts in it were not looked for`);
    return null;
  }
}

/** The text of the `.git/config` of the checkout at `path`, read through `deps`, or null when it cannot be read, which is said. */
function gitConfigOf(path: string, deps: CheckoutReads): string | null {
  try {
    return deps.readFile(join(path, ".git", "config"));
  } catch (error) {
    deps.out.note(`could not read ${join(path, ".git", "config")} (${(error as Error).message}), so ${path} is left out`);
    return null;
  }
}

/**
 * The repositories the code host's remote URLs in a `.git/config` name, `origin` first and the rest in file order.
 * @param config the text of a `.git/config`
 */
function remoteUrls(config: string): string[] {
  const remotes = remoteSectionsOf(config);
  return [...remotes.filter(({ name }) => name === "origin"), ...remotes.filter(({ name }) => name !== "origin")].flatMap(({ urls }) => urls);
}

type RemoteSection = { name: string; urls: string[] };

function remoteSectionsOf(config: string): RemoteSection[] {
  const remotes: RemoteSection[] = [];
  let current: RemoteSection | null = null;
  for (const line of config.split("\n")) current = sectionAfterLine(line, current, remotes);
  return remotes;
}

function sectionAfterLine(line: string, current: RemoteSection | null, remotes: RemoteSection[]): RemoteSection | null {
  const section = /^\s*\[remote "([^"]+)"\]\s*$/.exec(line);
  if (section !== null) return openRemote(section[1], remotes);
  if (/^\s*\[/.test(line)) return null;
  noteRemoteUrl({ line, current });
  return current;
}

function openRemote(name: string, remotes: RemoteSection[]): RemoteSection {
  const opened = { name, urls: [] };
  remotes.push(opened);
  return opened;
}

function noteRemoteUrl({ line, current }: { line: string; current: RemoteSection | null }): void {
  const url = /^\s*url\s*=\s*(\S.*?)\s*$/.exec(line);
  if (current !== null && url !== null) current.urls.push(url[1]);
}
