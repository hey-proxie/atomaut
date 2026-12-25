import type { poolFixture } from "../pool/pool-fixture.ts";
import type { ListedAgent } from "../../agents/herdr-agents.ts";

/** Looks up the listed agent whose pane herdr still has, by its run's name. */
export type AgentLookup = (name: string) => ListedAgent | undefined;

/** The pane a seated run holds: its workspace and its pane. */
export type PaneSeat = Readonly<{ workspace: string; pane: string }>;

/** What a live run is reconciled against: its name, the agents herdr lists, and the lookup of its pane. */
export type LiveRunReconcile = { name: string; listed: ReadonlyMap<string, ListedAgent>; withPane: AgentLookup };

/** What a new-ticket run is reconciled against: the lookup of its pane and the agents herdr lists. */
export type WriterReconcile = { withPane: AgentLookup; listed: ReadonlyMap<string, ListedAgent> };

/** The agents still working and the names already taken, against which a crashed run is readopted. */
export type CrashedRunReadopt = { working: ReadonlyMap<string, ListedAgent>; taken: Set<string> };

/** A run the board seats: its name, its run id and the label the log calls it by. */
export type Seated = Readonly<{ name: string; runId: string; label: string }>;

/** A pool made by the fixture for a restart test: the one the test starts and reads. */
export type ReadoptFixture = ReturnType<typeof poolFixture>;
