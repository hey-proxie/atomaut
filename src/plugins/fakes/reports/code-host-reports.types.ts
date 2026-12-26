import type { FakeBoard } from "./code-host-board.types.ts";
import type { FakeDora } from "./code-host-dora.types.ts";
import type { FakeHealth } from "./code-host-health.types.ts";
import type { FakeMessaging } from "../messages/code-host-messaging.types.ts";
import type { FakeSnapshot } from "./code-host-snapshot.types.ts";
import type { FakeTrace } from "../checks/code-host-trace.types.ts";

/** What these callers read of the world beyond its rows and pull requests, by group. */
export type FakeReports = { board: FakeBoard; health: FakeHealth; dora: FakeDora; trace: FakeTrace; messaging: FakeMessaging; snapshot: FakeSnapshot };
