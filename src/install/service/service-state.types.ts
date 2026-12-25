// @ts-check
/** The types of `service-state.ts`: its probe of one service, its old-named units, and its asynchronous call. */
import type { RunResult, ServiceState } from "./index.types.ts";

/** The one call that says whether a registered service runs, and how its result is read; `not-registered` when no call is needed (A11-478: shared by the synchronous and asynchronous reads). */
export type StateProbe = "not-registered" | Readonly<{ file: "launchctl" | "systemctl"; args: string[]; stateOf: (result: RunResult) => ServiceState }>;

/** The unit names a service carried before the units took the tool's name: its systemd service and timer, and its launchd label. */
export type OldUnitNames = { systemd: string; timer: string; launchd: string };

/** A call to `launchctl` or `systemctl` made asynchronously, so that a caller on the board thread holds no loop while it runs. */
export type AsyncRun = (file: "launchctl" | "systemctl", arguments_: readonly string[]) => Promise<RunResult>;
