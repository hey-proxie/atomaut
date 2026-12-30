import type { RoleIdentity } from "../../../src/plugins/contracts/code-host.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import type { DeclaredProject } from "../../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../../src/plugins/manifest/module.types.ts";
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

/** An App that is not installed on the organisation `login`, and the slug it is installed by. */
export type UninstalledApp = Readonly<{ login: string; slug: string }>;

/** The App, and its installation on one organisation. */
export type AppInstallation = Readonly<{ app: App; installation: NonNullable<OwnerInstallation["installation"]> }>;

/** What is thrown for an owner the App does not reach, given why the workers' account could not read it, or null. */
export type Refusal = (accountError: unknown) => unknown;

/** A board of a fake owner: its number, its title, and whether it is closed (absent means open). */
export type Project = { number: number; title: string; closed?: boolean };

/** A fake owner: whether it is an organisation or a user, and its boards. */
export type OwnerWorld = { kind: "Organization" | "User"; projects: Project[] };

/** The fake GitHub of a test: its owners, what it refuses, where the scheduler App is installed, and the boards made so far. */
export type World = { signedOut?: boolean; minterFails?: string; owners: Record<string, OwnerWorld>; refuse?: "create" | "read"; apps?: Record<string, string | null>; uninstalled?: string[]; created: string[] };

/** A call a fake GitHub recorded: what it said, and the environment it ran with. */
export type RecordedCall = { said: string; env: Readonly<Record<string, string>> };
