import type { CodeHostRepositories, HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { OnboardOutput } from "./onboard-output.types.ts";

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

/** The main checkouts a scan found in a folder, and whether the folder could be read. */
export type CheckoutsScan = Readonly<{ found: Checkout[]; folderRead: boolean }>;

/** The repository the main checkout at a path is of, or null when it is not one. */
export type RepositoryOf = (path: string) => HostRepository | null;

/** The picker's reads of the disk and the code host, and the `~` it writes paths with. */
export type Surroundings = Readonly<{
  /** `path` with the home folder as `~`. */
  shown(path: string): string;
  /** `path` with a leading `~` made the home folder. */
  expanded(path: string): string;
  /** The repository the main checkout at `path` is of, or null when it is not one, or its remotes name none on this host. */
  repositoryOf(path: string): HostRepository | null;
  /** The main checkouts in the folder and one level below it, and whether the folder could be read (when it could not, that is said and only the folder itself was looked at). */
  checkouts(): CheckoutsScan;
}>;

/** A `[remote "name"]` section of a `.git/config`, with the URLs it lists. */
export type RemoteSection = { name: string; urls: string[] };

/** One line of a `.git/config`, with the remote section it is in, if any. */
export type RemoteLineContext = { line: string; current: RemoteSection | null };
