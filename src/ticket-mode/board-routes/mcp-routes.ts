// @ts-check
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { BoardLogAsk, BoardLogRead } from "../board-log/board-log.ts";
import { boardLogRoute } from "../board-log/board-log-route.ts";
import { defaultDoctor, type DoctorRead, doctorRoute } from "./doctor-route.ts";
import { errorsRoute } from "./errors-route.ts";
import { type FollowRouteDeps, followRoute } from "../followed-pulls/route.ts";
import { type HostRead, hostRoute } from "./host-route.ts";
import { type PageAddress, pageAddressRoute } from "./page-address-route.ts";
import { paneRoute } from "../pane-screen/pane-route.ts";
import type { PaneTail } from "../pane-screen/pool-pane-read.ts";
import { pullArmRoute } from "../pull-routes/pull-arm-route.ts";
import { pullDisarmRoute } from "../pull-routes/pull-disarm-route.ts";
import { pullRerunRoute } from "../pull-routes/pull-rerun-route.ts";
import { type PullRouteDeps, pullRoute } from "../pull-routes/pull-route.ts";
import { repoFileRoute } from "./repo-file-route.ts";
import { type RunChangesDeps, runChangesRoute } from "./run-changes-route.ts";
import { settingsKeyRoute } from "../settings-view/settings-key-route.ts";
import type { SettingsKeyDependencies } from "../settings-view/settings-key-route.types.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { trackerReadRoute } from "./tracker-read-route.ts";
import { type TrackerWriteDeps, trackerWriteRoute } from "./tracker-write-route.ts";

/**
 * What the MCP's routes are given: the enabled tracker's source, the board's clock, the enabled code host (A11-477), and the repositories (`owner/name`) the board works in, which a bare `repo#n` is resolved against.
 * `queue` is the board's queue, whose run logs the run changes route reads; absent on a board that serves none.
 * `boardLog` and `host` (A11-478) read the board's own log and the host's health; each is the real reader when absent, so a caller that does not read them names neither. `pane` (A11-479) is the pool's read of a run's
 * terminal, absent on a board whose pool reads none. `pageAddress` (A11-480) is the board's reckoning of its page's address, absent on a board that makes none. `settings` (A11-504) is what a host setting is read and set
 * through, absent on a board that serves neither; `review` (HEY-5) is the pool's start or restart of a pull request's reviewer, absent on a board whose pool makes none, as `following` is, the pool's following of a pull request no run opened; `doctor` runs the host's doctor, the real one in a child when absent. `noteRefused` and `noteFiled` (A11-535) record a tracker's refusal of a new ticket for its plan's limit, and a ticket filed after it. `recentlyArchived` (HEY-293) is what the board archived lately.
 */
export type McpRouteDeps = Readonly<{
  source: TicketSource; now: () => number; codeHost: CodeHost; repositories: () => Promise<readonly string[]>;
  boardLog?: (ask: BoardLogAsk) => Promise<BoardLogRead>; host?: () => Promise<HostRead>; pane?: (key: string, lines: number) => Promise<PaneTail | null>;
  pageAddress?: () => Promise<PageAddress>;
  settings?: Omit<SettingsKeyDependencies, "decision">; doctor?: () => Promise<DoctorRead>;
  /** VictoriaLogs' address (`tickets.monitoring.logs`, HEY-289), which the errors route reads; absent or null on a board told of none. */
  monitoringLogs?: string | null;
  /** The board's state directory, where `disarm` keeps its holds (HEY-368) and `arm` ends them; absent on a board that serves none. */
  stateDir?: string;
} & Pick<TrackerWriteDeps, "noteRefused" | "noteFiled" | "movedRepo" | "fileElsewhere" | "say" | "unlinked" | "commented" | "recentlyArchived"> & Pick<PullRouteDeps, "review"> & Pick<RunChangesDeps, "queue"> & Pick<FollowRouteDeps, "following">>;

type Body = Readonly<Record<string, unknown>>;
type McpRequest = Readonly<{ method: string; path: string; body: Body; query: URLSearchParams }>;
type McpRoute = (deps: McpRouteDeps, request: McpRequest) => Promise<[number, unknown] | undefined>;

/**
 * The routes, tried in order: the first that answers is the answer. Each route is added here, not to `server.ts`, so each child ticket adds its route to this one list.
 * Every route here is the person's: the ticket hook refuses each of these paths to every run, as it refuses the queue actions.
 */
const MCP_ROUTES: readonly McpRoute[] = [
  (deps, { method, path, body }) => trackerWriteRoute(deps, { method, path, body }),
  (deps, { method, path, body, query }) => pullRoute(deps, method, { path, body, query }),
  (deps, { method, path, body, query }) => boardLogRoute(deps, { method, path, body, query }),
  (deps, { method, path }) => hostRoute(deps, method, path),
  (deps, { method, path, query }) => paneRoute(deps, { method, path, query }),
  (deps, { method, path }) => pageAddressRoute(deps, method, path),
  (deps, { method, path, body, query }) => settingsKeyRoute(deps.settings === undefined ? undefined : { ...deps.settings, decision: deps }, { method, path, body, query }),
  (deps, { method, path }) => doctorRoute(deps.doctor ?? defaultDoctor, method, path),
  (deps, { method, path, query }) => repoFileRoute(deps, { method, path, query }),
  (deps, { method, path, body }) => pullArmRoute(deps, { method, path, body }),
  (deps, { method, path, body }) => pullDisarmRoute(deps, { method, path, body }),
  (deps, { method, path, body }) => pullRerunRoute(deps, { method, path, body }),
  (deps, { method, path }) => trackerReadRoute(deps, { method, path }),
  (deps, { method, path, query }) => errorsRoute(deps, { method, path, query }),
  async (deps, { method, path, query }) => runChangesRoute(deps, { method, path, query }),
  (deps, { method, path, body }) => followRoute(deps, { method, path, body })];

/**
 * The answer of the first MCP route that names `method` and `path`, or undefined when none does.
 * @param deps the board's dependencies the routes read and act through
 * @param request the request's fields
 * @param request.method the request's HTTP method
 * @param request.path the request's path, without its search string
 * @param request.body the request's parsed JSON body
 * @param request.query the request's search parameters, empty when it has none
 */
export async function mcpRoutes(deps: McpRouteDeps, { method, path, body, query = new URLSearchParams() }: Readonly<{ method: string; path: string; body: Body; query?: URLSearchParams }>): Promise<[number, unknown] | undefined> {
  const request = { method, path, body, query };
  for (const route of MCP_ROUTES) {
    const answer = await route(deps, request);
    if (answer !== undefined) return answer;
  }
  return undefined;
}
