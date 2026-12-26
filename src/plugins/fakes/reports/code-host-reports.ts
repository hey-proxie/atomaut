// @ts-check
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import { boardOperations, emptyBoard } from "./code-host-board.ts";
import { doraOperations, emptyDora } from "./code-host-dora.ts";
import { emptyHealth, healthOperations } from "./code-host-health.ts";
import { emptyMessaging, messagingOperations } from "../messages/code-host-messaging.ts";
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { emptySnapshot, snapshotOperations } from "./code-host-snapshot.ts";
import { emptyTrace, traceOperations } from "../checks/code-host-trace.ts";
import type { FakeReports } from "./code-host-reports.types.ts";

export const emptyReports = (): FakeReports => ({ board: emptyBoard(), health: emptyHealth(), dora: emptyDora(), trace: emptyTrace(), messaging: emptyMessaging(), snapshot: emptySnapshot() });

const noProgramRunner = (): never => {
  throw new Error("the fake code host has no gh: a runner of the code host's program runs against the GitHub plugin");
};

/**
 * These operations act on the world and ignore the `run` their caller hands them.
 * @param world the fake world the operations act on
 */
export function reportOperations(world: FakeRowsWorld): Pick<CodeHostRows, "command" | "runnerWith" | "asyncRunnerWith"> & ReturnType<typeof boardOperations> & ReturnType<typeof healthOperations> & ReturnType<typeof doraOperations>
  & ReturnType<typeof traceOperations> & ReturnType<typeof messagingOperations> & ReturnType<typeof snapshotOperations> {
  return {
    command: "gh",
    runnerWith: () => noProgramRunner,
    asyncRunnerWith: () => noProgramRunner,
    ...boardOperations(world), ...healthOperations(world), ...doraOperations(world), ...traceOperations(world), ...messagingOperations(world), ...snapshotOperations(world),
  };
}
