import type { EventsDeclaration } from "../host-config/events-declaration.types.ts";
import type { GithubDeclaration } from "../host-config/github-identity.types.ts";
import type { GhDirectories } from "../host-config/code-host-reading.types.ts";
import type { TriageDeclaration } from "../host-config/triage-declaration.types.ts";
import type { HostMode } from "../host-config/tool-and-mode-reading.types.ts";
import type { HostProject } from "../host-config/projects-and-clones-reading.types.ts";
/** The fields of a host that name its tool, its state directory and its clones: each present only when the declaration names it. */
export type CheckoutFields = { tool?: string, toolVersion?: string, stateDir?: string, clones?: Readonly<Record<string, string>> };

/**
 * `tool`, `stateDir` and `clones` are ABSENT (the key is not there, never `undefined`) on a host that has not moved to decision 3's installed form, and a11ign's `host.json` is exactly that host until #2623 cuts over.
 * `triage` is the one key that `parseHostConfig` ALWAYS sets (a hand-built `HostConfig` in a test may leave it out, hence the `?`), `{ provider: "none" }` when the declaration has none, because "no triage" is a value the
 * wake path reads and not a question it asks of the shape (a later row routes on it; this one routes nothing).
 */
export type HostConfig = { schema: number, home: string, binDir: string, primary: string, projects: HostProject[], gh: GhDirectories, tool?: string, toolVersion?: string, stateDir?: string, clones?: Readonly<Record<string, string>>, mode?: HostMode, servesTickets?: true, triage?: Readonly<TriageDeclaration>, events?: Readonly<EventsDeclaration>, github?: Readonly<GithubDeclaration> };

/** The options of a state entry's path: the host declaration, the home folder, and the environment. */
export type StateEntryOptions = { host?: Pick<HostConfig, "stateDir">; home?: string | undefined; env?: Record<string, string | undefined>; };

/** Reads a file's text, as the host configuration reads its declaration. */
export type ReadHostFile = (path: string, encoding: "utf8") => string;

/** The parts a host configuration is assembled from: its primary project, its projects, and its checkouts. */
export type AssembledParts = { primary: string; projects: HostProject[]; checkouts: CheckoutFields; };

/** The primary project and the projects of a host declaration. */
export type HostSpineParts = { primary: string; projects: HostProject[]; };

/** The options of the host declaration's path: the environment it is read from, and the checkout root. */
export type HostConfigPathOptions = { env?: Record<string, string | undefined>; root?: string; };

/** The host declaration this tool reads once and keeps: empty until the first read. */
export type HomeHostCache = { config?: Readonly<HostConfig> };
