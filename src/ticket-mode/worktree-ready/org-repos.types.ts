import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { CodeHostRepositories, HostRepository, RepositoryOwner } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Git } from "./index.types.ts";

/** The machine's clones, by the host file's key: the folder each one is at. */
export type Clones = Readonly<Record<string, string>>;

/** A reading that could not be made, with the reason it could not. */
export type Unreadable = Readonly<{ unreadable: string }>;

/** The repositories of the organisation, live and not archived, or why they could not be read. */
export type OrgReading = Readonly<{ repositories: readonly HostRepository[] }> | Unreadable;

/** What listing the organisation starts from: the code host's `repositories` group and the owners of the machine's clones, or why neither can be had. */
export type OrganisationListing = Readonly<{ listing: CodeHostRepositories; owners: readonly string[] }> | Unreadable;

/** The options of `namedIn`: the organisation's live repositories, the machine's clones and the code host that names the repositories. */
export type NamedInOptions = { live: readonly HostRepository[]; clones: Clones; codeHost: CodeHost };

/** The key of a clone, in any case, and the lists it is read against. */
export type CloneKeyLookup = Readonly<{ key: string; live: readonly HostRepository[]; clones: Clones; codeHost: CodeHost }>;

/** What the board needs to clone a repository: the machine's `clones`, read only, `recordClone`, which keeps a new clone in the caller's own record of them (the pool's settings), the host file to record it in, `git`, and how long a clone may take. */
export type CloneSeams = Readonly<{ clones: Clones; recordClone: (key: string, path: string) => void; hostFile: string | undefined; codeHost: CodeHost; git: Git; timeoutMs?: number }>;

/** The folder a clone is made in: the folder the clones are kept in, its name, its path, and the host file that records it. */
export type CloneSlot = Readonly<{ root: string; folder: string; path: string; hostFile: string }>;

/** How a clone is run: the code host that names the repository, `git`, and how long the clone may take. */
export type CloneRun = Readonly<{ codeHost: CodeHost; git: Git; timeoutMs: number }>;

/** Where a clone goes: the folder the clones are kept in, the staging folder git clones into, the folder the finished clone is renamed to, and how git runs and how long it may take. */
export type StagingPlan = Readonly<{ root: string; staging: string; path: string; git: Git; timeoutMs: number }>;

/** A clone started in its staging folder, and the attempt it belongs to, which is abandoned once the board stops waiting for it. */
export type CloneStart = Readonly<{ root: string; staging: string; git: Git; attempt: { abandoned: boolean } }>;

/** A clone the board waits for: its work, the staging folder and folder it goes to, how long it may take, and how to abandon it. */
export type CloneWait = Readonly<{ work: Promise<string>; staging: string; path: string; timeoutMs: number; abandon: () => void }>;

/** The host file as a test reads it back after a clone is recorded in it. */
export type HostFileRecord = { _prose: string; clones: Record<string, string> };

/** The handle a test's stalled clone exposes, so the test can end the git process it stands in for. */
export type StallHandle = { stop: () => void };

/** The owner a test's fake code host is asked about, by its login. */
export type OwnerLogin = Pick<RepositoryOwner, "login">;
