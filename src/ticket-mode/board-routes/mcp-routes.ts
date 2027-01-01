// @ts-check
import { wholeFilingsRoute } from "../board-filing/into-ticket/detail-route.ts";
import { boardLogRoute } from "../board-log/board-log-route.ts";
import { followRoute } from "../followed-pulls/route.ts";
import { monitoringReadRoute } from "../monitoring-read/route.ts";
import { paneRoute } from "../pane-screen/pane-route.ts";
import { pullArmRoute } from "../pull-routes/pull-arm-route.ts";
import { pullDisarmRoute } from "../pull-routes/pull-disarm-route.ts";
import { pullHoldRoute } from "../pull-routes/pull-hold-route.ts";
import { pullRerunRoute } from "../pull-routes/pull-rerun-route.ts";
import { pullRoute } from "../pull-routes/pull-route.ts";
import { retroRoute } from "../retro-figures/route.ts";
import { settingsKeyRoute } from "../settings-view/settings-key-route.ts";
import { defaultDoctor, doctorRoute } from "./doctor-route.ts";
import { errorsRoute } from "./errors-route.ts";
import { hostRoute } from "./host-route.ts";
import type { Answer } from "./index.types.ts";
import { journalRoute } from "./journal-route.ts";
import type { McpCall, McpRoute, McpRouteDependencies } from "./mcp-routes.types.ts";
import { pageAddressRoute } from "./page-address-route.ts";
import { repositoryFileRoute } from "./repository-file-route.ts";
import { runChangesRoute } from "./run-changes-route.ts";
import { trackerReadRoute } from "./tracker-read-route.ts";
import { trackerWriteRoute } from "./tracker-write-route.ts";

/**
 * The routes, tried in order: the first that answers is the answer. Each route is added here, not to `server.ts`, so each child ticket adds its route to this one list.
 * Every route here is the person's: the ticket hook refuses each of these paths to every run, as it refuses the queue actions.
 */
const MCP_ROUTES: readonly McpRoute[] = [
  (dependencies, { method, path, query }) => wholeFilingsRoute(dependencies, { method, path, query }),
  (dependencies, { method, path, body }) => trackerWriteRoute(dependencies, { method, path, body }),
  (dependencies, { method, path, body, query }) => pullRoute(dependencies, method, { path, body, query }),
  (dependencies, { method, path, body, query }) => boardLogRoute(dependencies, { method, path, body, query }),
  (dependencies, { method, path }) => hostRoute(dependencies, method, path),
  (dependencies, { method, path, query }) => paneRoute(dependencies, { method, path, query }),
  (dependencies, { method, path }) => pageAddressRoute(dependencies, method, path),
  (dependencies, { method, path, body, query }) => settingsKeyRoute(dependencies.settings === undefined ? undefined : { ...dependencies.settings, decision: dependencies }, { method, path, body, query }),
  (dependencies, { method, path }) => doctorRoute(dependencies.doctor ?? defaultDoctor, method, path),
  (dependencies, { method, path, query }) => repositoryFileRoute(dependencies, { method, path, query }),
  (dependencies, { method, path, body }) => pullArmRoute(dependencies, { method, path, body }),
  (dependencies, { method, path, body }) => pullDisarmRoute(dependencies, { method, path, body }),
  (dependencies, { method, path, body }) => pullHoldRoute(dependencies, { method, path, body }),
  (dependencies, { method, path, body }) => pullRerunRoute(dependencies, { method, path, body }),
  (dependencies, { method, path }) => trackerReadRoute(dependencies, { method, path }),
  (dependencies, { method, path, query }) => errorsRoute(dependencies, { method, path, query }),
  (dependencies, { method, path, query }) => journalRoute(dependencies, { method, path, query }),
  (dependencies, { method, path, query }) => monitoringReadRoute(dependencies, { method, path, query }),
  (dependencies, { method, path, query }) => retroRoute(dependencies, { method, path, query }),
  async (dependencies, { method, path, query }) => runChangesRoute(dependencies, { method, path, query }),
  (dependencies, { method, path, body }) => followRoute(dependencies, { method, path, body })];

/**
 * The answer of the first MCP route that names `method` and `path`, or undefined when none does.
 * @param dependencies the board's dependencies the routes read and act through
 * @param request the request's fields
 * @param request.method the request's HTTP method
 * @param request.path the request's path, without its search string
 * @param request.body the request's parsed JSON body
 * @param request.query the request's search parameters, empty when it has none
 */
export async function mcpRoutes(dependencies: McpRouteDependencies, { method, path, body, query = new URLSearchParams() }: McpCall): Promise<Answer | undefined> {
  const request = { method, path, body, query };
  for (const route of MCP_ROUTES) {
    const answer = await route(dependencies, request);
    if (answer !== undefined) return answer;
  }
  return undefined;
}
