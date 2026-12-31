/**
 * module: how `ticket:serve` and `ticket:ui` refuse to start (HEY-123) -- a host file the settings refuse, or a port that cannot be listened on, exits 2, which their service manager does not restart
 */
import type { Server } from "node:net";

import { REFUSED_EXIT } from "../../install/service/refused-exit.ts";
import { PluginActivationRefusalError } from "../../plugins/activation/code-host-slot.ts";
import { TicketSettingsRefusalError } from "../settings/settings-refusal.ts";
import type { LineSay, ListenFailureHandler } from "./start-exit.types.ts";

const FAILED_EXIT = 1;

/** The exit status for `error`, which stopped a daemon from starting: a host file the settings refuse, and a plugin's refusal that says a restart cannot mend it (HEY-180), are still refused at the next start; anything else may be gone by then, so it is restarted. */
export const startExitCode = (error: unknown): number => (isRefusedForGood(error) ? REFUSED_EXIT : FAILED_EXIT);

/** Whether `error` is a refusal that the next start would meet again. */
const isRefusedForGood = (error: unknown): boolean => error instanceof TicketSettingsRefusalError || isFinalActivationRefusal(error);

/** Whether `error` is a plugin's refusal that says a restart cannot mend it. */
const isFinalActivationRefusal = (error: unknown): boolean => error instanceof PluginActivationRefusalError && error.final;

/** Ends the process with the refusal's status when `server` cannot listen on `port`, saying so through `say`. Call it before `listen`. */
export function refuseOnListenFailure(server: Server, port: number, say: LineSay): void {
  onListenFailure(server, (error) => {
    say(`cannot listen on 127.0.0.1:${port}: ${error.message}`);
    process.exit(REFUSED_EXIT);
  });
}

/** Calls `failed` with the error that stops `server` from listening. Once `server` listens this handler is gone, so a later error of it is a crash and not a failed start. Call it before `listen`. */
export function onListenFailure(server: Server, failed: ListenFailureHandler): void {
  server.once("error", failed);
  server.once("listening", () => server.off("error", failed));
}
