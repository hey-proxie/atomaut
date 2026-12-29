import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { BoardLogAsk, BoardLogRead } from "../board-log/board-log.types.ts";
import type { FollowRouteDependencies } from "../followed-pulls/route.types.ts";
import type { PaneTail } from "../pane-screen/pool-pane-read.types.ts";
import type { PullRouteDependencies } from "../pull-routes/index.types.ts";
import type { PullHoldDependencies } from "../pull-routes/pull-hold-route.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { SettingsKeyDependencies } from "../settings-view/settings-key-route.types.ts";
import type { DoctorRead } from "./doctor-route.types.ts";
import type { HostRead } from "./host-route.types.ts";
import type { Body } from "./index.types.ts";
import type { PageAddress } from "./page-address-route.types.ts";
import type { RunChangesDependencies } from "./run-changes-route.types.ts";
import type { TrackerWriteDependencies } from "./tracker-write-route.types.ts";

/**
 * What the MCP's routes are given: the enabled tracker's source, the board's clock, the enabled code host (A11-477), and the repositories (`owner/name`) the board works in, which a bare `repo#n` is resolved against.
 * `queue` is the board's queue, whose run logs the run changes route reads; absent on a board that serves none.
 * `boardLog` and `host` (A11-478) read the board's own log and the host's health; each is the real reader when absent, so a caller that does not read them names neither. `pane` (A11-479) is the pool's read of a run's
 * terminal, absent on a board whose pool reads none. `pageAddress` (A11-480) is the board's reckoning of its page's address, absent on a board that makes none. `settings` (A11-504) is what a host setting is read and set
 * through, absent on a board that serves neither; `review` (HEY-5) is the pool's start or restart of a pull request's reviewer, absent on a board whose pool makes none, as `following` is, the pool's following of a pull request no run opened; `doctor` runs the host's doctor, the real one in a child when absent. `noteRefused` and `noteFiled` (A11-535) record a tracker's refusal of a new tick
 */
export type McpRouteDependencies = Readonly<{
  source: TicketSource; now: () => number; codeHost: CodeHost; repositories: () => Promise<readonly string[]>;
  boardLog?: (ask: BoardLogAsk) => Promise<BoardLogRead>; host?: () => Promise<HostRead>; pane?: (key: string, lines: number) => Promise<PaneTail | null>; transcriptAt?: (entry: Entry) => number | null;
  pageAddress?: () => Promise<PageAddress>;
  settings?: Omit<SettingsKeyDependencies, "decision">; doctor?: () => Promise<DoctorRead>;
  /** VictoriaLogs' address (`tickets.monitoring.logs`, HEY-289), which the errors route reads; absent on a board told of none. */
  monitoringLogs?: string;
  /** The metrics store's address (`tickets.monitoring.metrics`, HEY-592): the figure store's beside `monitoringLogs`, and without it the other host's read door. */
  monitoringMetrics?: string;
  /** The board's state directory, where `disarm` keeps its holds (HEY-368) and `arm` ends them; absent on a board that serves none. */
  stateDir?: string;
} & Pick<TrackerWriteDependencies, "noteRefused" | "noteFiled" | "movedRepo" | "fileElsewhere" | "say" | "unlinked" | "linkWritten" | "commented" | "moved" | "recentlyArchived"> & Pick<PullRouteDependencies, "review" | "recorded"> & Pick<RunChangesDependencies, "queue"> & Pick<FollowRouteDependencies, "following"> & Pick<PullHoldDependencies, "personHold">>;

/** The request an MCP route is asked: its method, its path, its parsed body and its query. */
export type McpRequest = Readonly<{ method: string; path: string; body: Body; query: URLSearchParams }>;

/** The fields an MCP request is called with, where the query may be left out. */
export type McpCall = Readonly<{ method: string; path: string; body: Body; query?: URLSearchParams }>;

/** One MCP route: it answers a request it names, or gives `undefined` for any other. */
export type McpRoute = (dependencies: McpRouteDependencies, request: McpRequest) => Promise<[number, unknown] | undefined>;
