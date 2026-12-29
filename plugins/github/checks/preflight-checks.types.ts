import type { RoleIdentity } from "../../../src/plugins/contracts/code-host.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import type { DeclaredProject, PluginRepairs, PluginSettings } from "../../../src/plugins/manifest.types.ts";
import type { OwnerInstallation } from "../app-token/installation-reads.types.ts";
import type { AsyncGh } from "../index.types.ts";

/** A GitHub App the host declares for a role. */
export type App = Extract<RoleIdentity, { mode: "github-apps" }>;

/** One entry of a project declaration's tracker. */
export type TrackerEntry = DeclaredProject["tracker"][number];

/** One declared board: the title one is created with (the repository's name of the first entry that declares it), and the keys of every entry that declares it. */
export type Board = Readonly<{ owner: string; number: number; title: string; keys: readonly string[] }>;

/** What the rows are read with. */
export type Asking = Readonly<{ settings: PluginSettings; deps: PluginDependencies }>;

/** A board's owner as GitHub knows it. */
export type Owner = Readonly<{ id: string; kind: "Organization" | "User" }>;

/** How the boards of one owner are reached: the `gh` that asks, whether it may create one, and what a person grants when it may not. */
export type Access = Readonly<{ gh: AsyncGh; mayCreate: boolean; grant: string }>;

/** A board's owner, and how its boards are reached. */
export type Reach = Readonly<{ owner: Owner; access: Access }>;

/** A role the host declares an App for. */
export type RoleApp = Readonly<{ role: string; app: App }>;

/** The code repositories of one owner. */
export type OwnedRepos = Readonly<{ owner: string; repos: readonly string[] }>;

/** A question for the minter: the App it is about, its arguments, and the environment laid over the App's own. */
export type MinterQuestion = Readonly<{ app: App; args: readonly string[]; env?: Readonly<Record<string, string>> }>;

/** The number GitHub gave a board, and the numbers the owner's other entries declared as it was asked for. */
export type Numbered = Readonly<{ number: number; taken: readonly number[] }>;

/** A read or a write of GitHub that answers a value, which may be refused. */
export type Attempt<T> = () => Promise<T>;

/** What an absent board's row is made with: how its owner is reached, and the dependencies that give its repair. */
export type AbsentRowContext = Readonly<{ reach: Reach; deps: PluginDependencies }>;

/** An App that is not installed on the organisation `login`, and the slug it is installed by. */
export type UninstalledApp = Readonly<{ login: string; slug: string }>;

/** The App, and its installation on one organisation. */
export type AppInstallation = Readonly<{ app: App; installation: NonNullable<OwnerInstallation["installation"]> }>;

/** What is thrown for an owner the App does not reach, given why the workers' account could not read it, or null. */
export type Refusal = (accountError: unknown) => unknown;

/** The repairs that write a board's number, and the dependencies that read the declaration. */
export type BoardRepairContext = Readonly<{ repairs: PluginRepairs; deps: PluginDependencies }>;

/** The board of a title that was found or made, and what was done to reach it. */
export type BoardAnswer = Readonly<{ number: number; did: string }>;

/** A project board as GitHub lists it: its number, its title, and whether it is closed. */
export type ListedProject = { number: number; title: string; closed: boolean };

/** A board of a fake owner: its number, its title, and whether it is closed (absent means open). */
export type Project = { number: number; title: string; closed?: boolean };

/** A fake owner: whether it is an organisation or a user, and its boards. */
export type OwnerWorld = { kind: "Organization" | "User"; projects: Project[] };

/** The fake GitHub of a test: its owners, what it refuses, where the scheduler App is installed, and the boards made so far. */
export type World = { signedOut?: boolean; minterFails?: string; owners: Record<string, OwnerWorld>; refuse?: "create" | "read"; apps?: Record<string, string | null>; uninstalled?: string[]; created: string[] };

/** A call a fake GitHub recorded: what it said, and the environment it ran with. */
export type RecordedCall = { said: string; env: Readonly<Record<string, string>> };

/** The answer to the read of one board of an owner, keyed by the kind of owner asked. */
export type BoardNodeAnswer = Record<string, { projectV2: unknown }>;

/** The answer to the read of who a login is. */
export type OwnerAnswer = { repositoryOwner: { id: string; __typename: Owner["kind"] } | null };

/** The answer to the read of an owner's boards by title, keyed by the kind of owner asked. */
export type BoardListAnswer = Record<string, { projectsV2: { nodes: ListedProject[] } }>;

/** The answer to the making of a board. */
export type MadeBoardAnswer = { createProjectV2: { projectV2: { number: number } } };
