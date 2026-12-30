import type { activatePlugins } from "../../plugins/active.ts";
import type { BoardLoad } from "../board-load/board-load.ts";
import type { PressureRead } from "../board-routes/host-route.types.ts";
import type { startBoardThread } from "../board-thread.ts";
import type { ForcedSaves } from "../host-pressure/pressure-watch/forced-saves.ts";
import type { Relief } from "../host-pressure/relief.ts";
import type { startHealth } from "../instance-health/health-route.ts";
import type { Jobserver } from "../jobserver/service.ts";
import type { LimitSeams } from "../memory-folder/limits.types.ts";
import type { MemoryFolderPlace, MemoryPlaceSeams } from "../memory-folder/place.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { servedFigures } from "../reliability/served.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { BoardDependencies } from "./board-types.types.ts";
import type { createBoard } from "./create-board.ts";

/** The board an instance serves: what `createBoard` makes. */
export type Board = ReturnType<typeof createBoard>;

/** The health route's figures, as `startHealth` makes them. */
export type Health = ReturnType<typeof startHealth>;

/** The figures `/api/health` serves, as `servedFigures` makes them. */
export type Served = ReturnType<typeof servedFigures>;

/** What the instance sets only once it is serving, and what is read of it before then. */
export type Live = { thread: ReturnType<typeof startBoardThread> | null; stopHints: () => void; isStopping: boolean };

/** A made instance, not yet serving. */
export type Instance = Readonly<{ settings: TicketSettings; health: Health; board: Board; boardDeps: BoardDependencies; jobserver: Jobserver; live: Live }>;

/** What a stand-in gives for the host's shared memory: what the memory folders' place is read through, and how big an entry of a folder is. */
export type MemoryHost = Readonly<{ place: MemoryPlaceSeams; bytesUnder: LimitSeams["bytesUnder"] }>;

/** What the board remembers of its reviewers: the head each was started for, and those seen. */
export type ReviewersSeen = Readonly<{ heads: Map<string, string>; seen: Map<string, number> }>;

/** What activates the board's plugins and what its reviewers' memory place is read through, where a test gives them. */
export type ActivationSeams = Readonly<{ activate?: typeof activatePlugins; memoryHost?: MemoryHost; runScopes?: ScopeSeams; herdrCall?: PoolContext["herdrCall"] }>;

/** What the board is made with besides its settings and plugins: its load, the figures `/api/health` serves, what is set later, the board once made, and a stand-in for the host's shared memory where a test gives one. */
export type Around = Readonly<{ load: BoardLoad; served: Served; live: Live; board: () => Board; memoryHost?: MemoryHost }>;

/** What the instance's pool reads of the host, the jobserver, the choice file, the fleet command and the memory folders' place. */
export type PoolInputs = Readonly<{ jobserver: Jobserver; around: Around; choicePath: string; fleetCommand: readonly string[]; memory: MemoryFolderPlace | undefined }>;

/** The load and the health figures an instance is started with. */
export type InstanceMonitors = Readonly<{ load: BoardLoad; health: Health }>;

/** The board's dependencies made for it, with the jobserver that budgets its work. */
export type MadeBoardDependencies = Readonly<{ boardDeps: BoardDependencies; jobserver: Jobserver }>;

/** The queue and choice files of a board, in its state directory. */
export type BoardPaths = Readonly<{ queuePath: string; choicePath: string }>;

/** What of the pressure guard the host's pressure is read from. */
export type PressureParts = Readonly<{ jobserver: Pick<Jobserver, "hostView">; relief: Pick<Relief, "frozen">; forcedSaves: Pick<ForcedSaves, "read"> }>;

/** The jobserver of a board, and the host's pressure as the board reads it. */
export type GuardedBoard = Readonly<{ jobserver: Jobserver; pressure: () => PressureRead }>;
