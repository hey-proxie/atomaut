import type { PluginDependencies } from "../../../../src/plugins/manifest.ts";
import type { PluginRepairs } from "../../../../src/plugins/manifest/doctor.types.ts";
import type { Reach } from "../preflight-checks.types.ts";

/** What an absent board's row is made with: how its owner is reached, and the dependencies that give its repair. */
export type AbsentRowContext = Readonly<{ reach: Reach; deps: PluginDependencies }>;

/** The repairs that write a board's number, and the dependencies that read the declaration. */
export type BoardRepairContext = Readonly<{ repairs: PluginRepairs; deps: PluginDependencies }>;

/** The board of a title that was found or made, and what was done to reach it. */
export type BoardAnswer = Readonly<{ number: number; did: string }>;

/** The number GitHub gave a board, and the numbers the owner's other entries declared as it was asked for. */
export type Numbered = Readonly<{ number: number; taken: readonly number[] }>;

/** A project board as GitHub lists it: its number, its title, and whether it is closed. */
export type ListedProject = { number: number; title: string; closed: boolean };

/** The answer to the read of an owner's boards by title, keyed by the kind of owner asked. */
export type BoardListAnswer = Record<string, { projectsV2: { nodes: ListedProject[] } }>;

/** The answer to the making of a board. */
export type MadeBoardAnswer = { createProjectV2: { projectV2: { number: number } } };
