import type { boardDependenciesOf } from "../server/instance.ts";
import type { ActivationSeams } from "../server/instance.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { MemoryFolderPlace } from "./place.types.ts";

/** What the instance's board dependencies are made from, which a test stands in for. */
export type InstanceParts = Parameters<typeof boardDependenciesOf>;

/** The place of the memory folders as a reviewer's board is given it. */
export type ReviewersPlace = MemoryFolderPlace | undefined;

/** The part of a plugins' activation a test stands in for: it reads what the reviewing helpers were built with. */
export type ActivationStandIn = (providers: unknown, catalog: unknown, options: { deps: { reviewing: { board: () => { memoryFolders?: ReviewersPlace } } } }) => Promise<unknown>;

/** One way the plugins are activated: the board's, or `ticket:review`'s. */
export type Activation = (settings: TicketSettings, seams: ActivationSeams) => Promise<unknown>;

/** What a reviewer board holds of what the board remembers of its reviewers. */
export type ReviewersRemembered = { heads?: unknown; seen?: unknown };

/** What puts a reviewer's pane in its scope, as a reviewer's board is given it. */
export type ReviewerScoping = ((label: string, pane: string) => Promise<void>) | undefined;

/** What a reviewer board holds of the scoping of its panes. */
export type ReviewersScoped = { scopePane?: ReviewerScoping };
