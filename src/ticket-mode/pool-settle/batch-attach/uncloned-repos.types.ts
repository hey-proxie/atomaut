import type { HostRepository } from "../../../plugins/contracts/code-host/repository-picking.types.ts";

/** What the board did with the repositories a batch's planner named that this machine holds no clone of (A11-355): the tickets it gave none, with why, and the key the host file holds the clone of each other under. */
export type Placing = Readonly<{ refused: ReadonlyMap<string, string>; placed: ReadonlyMap<string, string> }>;

/** A plan placed by the name of its repository: the repository, and which ones it is refused or placed in. */
export type PlaceNamedRequest = Readonly<{ key: string; named: HostRepository; refused: Map<string, string>; placed: Map<string, string> }>;
