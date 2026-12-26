


// @ts-check
/** The fixed service names that the modules under `service/` share; their types are in `index.types.ts`. */

export const SERVICE_NAMES = Object.freeze(["herdr", "instance", "ui", "terminal", "auto-update", "watchdog", "listener"] as const);
export type ServiceName = (typeof SERVICE_NAMES)[number];

/** The service that runs `atomaut update`, and so the one whose own units an update may be running in. */
export const UPDATER: ServiceName = "auto-update";

/** The services that run the tool's code, which `update` restarts once `current` has moved. herdr is never restarted by an update; the terminal runs the plugin's, and the updater is the one moving it. */
export const TOOL_SERVICES: readonly ServiceName[] = Object.freeze(["instance", "ui", "listener"]);
