import { join } from "node:path";

import type { HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { CheckoutReads, CheckoutsScan, RemoteLineContext, RemoteSection, RepositoryOf, Surroundings } from "./onboard-surroundings.types.ts";

const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(["node_modules"]);

/**
 * The scan reads each main checkout's `.git/config` and asks the code host which repository its remote is, so it starts no process and needs no sign-in. A linked worktree shares its main checkout's remote, so it is skipped. An unreadable folder is said once, so it is not taken for an empty one.
 * @param dependencies the reads of the disk and the code host
 */
export function surroundingsOf(dependencies: CheckoutReads): Surroundings {
  const { cwd, home } = dependencies;
  const repositoryOf = repositoryReaderOf(dependencies);
  return {
    shown: (path) => (path === home ? "~" : (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path)),
    expanded: (path) => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path),
    repositoryOf,
    checkouts: () => checkoutsIn(cwd, dependencies, repositoryOf),
  };
}

function repositoryReaderOf(dependencies: CheckoutReads): RepositoryOf {
  const repositoryAt = new Map<string, HostRepository | null>();
  return (path) => {
    if (!repositoryAt.has(path)) repositoryAt.set(path, readCheckoutRepository(path, dependencies));
    return repositoryAt.get(path) ?? null;
  };
}

function readCheckoutRepository(path: string, dependencies: CheckoutReads): HostRepository | null {
  if (!dependencies.isDirectory(join(path, ".git"))) return null;
  const config = gitConfigOf(path, dependencies);
  if (config === null) return null;
  return remoteUrls(config).map((url) => dependencies.repositories.repositoryOfRemote(url)).find((repository) => repository !== null) ?? null;
}

function checkoutsIn(cwd: string, dependencies: CheckoutReads, repositoryOf: RepositoryOf): CheckoutsScan {
  const below = checkoutFoldersBelow(cwd, dependencies);
  const found = [cwd, ...(below ?? [])].flatMap((path) => {
    const repository = repositoryOf(path);
    return repository === null ? [] : { repository, path };
  });
  return { found, folderRead: below !== null };
}

function checkoutFoldersBelow(cwd: string, dependencies: CheckoutReads): string[] | null {
  try {
    return dependencies.listDir(cwd).filter((name) => !name.startsWith(".") && !SKIPPED_FOLDERS.has(name)).toSorted((a, b) => Number(a > b) - Number(a < b)).map((name) => join(cwd, name));
  } catch (error) {
    dependencies.out.note(`could not read ${cwd} (${(error as Error).message}), so the checkouts in it were not looked for`);
    return null;
  }
}

/** The text of the `.git/config` of the checkout at `path`, read through `dependencies`, or null when it cannot be read, which is said. */
function gitConfigOf(path: string, dependencies: CheckoutReads): string | null {
  try {
    return dependencies.readFile(join(path, ".git", "config"));
  } catch (error) {
    dependencies.out.note(`could not read ${join(path, ".git", "config")} (${(error as Error).message}), so ${path} is left out`);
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

function noteRemoteUrl({ line, current }: RemoteLineContext): void {
  const url = /^\s*url\s*=\s*(\S.*?)\s*$/.exec(line);
  if (current !== null && url !== null) current.urls.push(url[1]);
}
