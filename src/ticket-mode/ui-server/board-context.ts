/** What the board's request handlers are given: every dependency, with its default. */
import { TOOL_ROOT } from "../../install/paths.ts";
import { reportRoutes } from "../board-routes/ui-server-reports.ts";
import { createPairing } from "../remote-access/pairing.ts";
import type { UiDependencies } from "../ui-server.types.ts";
import { healBuildOf } from "./build-serving.ts";

/**
 * The state of the board's request handlers, read from the dependencies. Each dependency that has a default is given its default here.
 * @param dependencies every dependency the board is given
 */
export function boardContext(dependencies: UiDependencies) {
  const { port, key, sessions, read, connections } = dependencies;
  const pairing = dependencies.pairing ?? createPairing();
  const heal = dependencies.healBuild ?? (dependencies.uiBuilds === undefined ? healBuildOf(TOOL_ROOT) : undefined);
  const reports = reportRoutes(dependencies);
  return { deps: dependencies, port, key, sessions, read, connections, forward: dependencies.forward, lastKnown: dependencies.lastKnown, pairing, heal, reports };
}
