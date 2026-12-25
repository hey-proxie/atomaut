// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import { boardOperations, emptyBoard } from "./code-host-board.ts";
import type { FakeBoard } from "./code-host-board.types.ts";
import { doraOperations, emptyDora } from "./code-host-dora.ts";
import type { FakeDora } from "./code-host-dora.types.ts";
import { emptyHealth, healthOperations, type FakeHealth } from "./code-host-health.ts";
import { emptyMessaging, messagingOperations, type FakeMessaging } from "./code-host-messaging.ts";
import type { FakeRowsWorld } from "./code-host-rows.ts";
import { emptySnapshot, snapshotOperations, type FakeSnapshot } from "./code-host-snapshot.ts";
import { emptyTrace, traceOperations, type FakeTrace } from "./code-host-trace.ts";

/** What these callers read of the world beyond its rows and pull requests, by group. */
export type FakeReports = { board: FakeBoard; health: FakeHealth; dora: FakeDora; trace: FakeTrace; messaging: FakeMessaging; snapshot: FakeSnapshot };

export const emptyReports = (): FakeReports => ({ board: emptyBoard(), health: emptyHealth(), dora: emptyDora(), trace: emptyTrace(), messaging: emptyMessaging(), snapshot: emptySnapshot() });

/**
 * A fake has no program, so its runners throw. A test of code that starts the code host's program runs against the GitHub plugin.
 * @param what the runner the error names
 */
const noProgram = (what: string) => (): never => {
  throw new Error(`the fake code host has no gh: ${what} runs against the GitHub plugin`);
};

/**
 * These operations act on the world and ignore the `run` their caller hands them.
 * @param world the fake world the operations act on
 */
export function reportOperations(world: FakeRowsWorld): Pick<CodeHostRows, "command" | "runnerWith" | "asyncRunnerWith"> & ReturnType<typeof boardOperations> & ReturnType<typeof healthOperations> & ReturnType<typeof doraOperations>
  & ReturnType<typeof traceOperations> & ReturnType<typeof messagingOperations> & ReturnType<typeof snapshotOperations> {
  return {
    command: "gh",
    runnerWith: () => noProgram("a runner of the code host's program"),
    asyncRunnerWith: () => noProgram("a runner of the code host's program"),
    ...boardOperations(world), ...healthOperations(world), ...doraOperations(world), ...traceOperations(world), ...messagingOperations(world), ...snapshotOperations(world),
  };
}
