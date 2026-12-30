/** A written count of calls, and the fake deps that read it. */

import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { CALLS_FILE, WINDOW_MS } from "../calls/call-log.ts";

export const HOUR = WINDOW_MS;

export const NOW = 10 * HOUR;
export const dependenciesWith = (file: string | undefined) => fakePluginDependencies({ stateDir: "/state", readFile: (path) => { if (file !== undefined && path === `/state/${CALLS_FILE}`) return file; throw new Error("ENOENT"); } });
export const written = (calls: number, failures: number, at = NOW - 60_000) => JSON.stringify({ at, windowMs: HOUR, calls, failures });
