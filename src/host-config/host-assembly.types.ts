import type { HostProject } from "./projects-and-clones-reading.types.ts";

/** The fields of a host that name its tool, its state directory and its clones: each present only when the declaration names it. */
export type CheckoutFields = { tool?: string, toolVersion?: string, stateDir?: string, clones?: Readonly<Record<string, string>> };

/** The parts a host configuration is assembled from: its primary project, its projects, and its checkouts. */
export type AssembledParts = { primary: string; projects: HostProject[]; checkouts: CheckoutFields; };

/** The primary project and the projects of a host declaration. */
export type HostSpineParts = { primary: string; projects: HostProject[]; };
