/**
 * module: how `ticket:serve` and `ticket:ui` refuse to start (HEY-123) -- a host file the settings refuse, or a port that cannot be listened on, exits 2, which their service manager does not restart
 */
import type { Server } from "node:net";
import { REFUSED_EXIT } from "../install/refused-exit.ts";
import { TicketSettingsRefusal } from "./settings-refusal.ts";

const FAILED_EXIT = 1;

/** The exit status for `error`, which stopped a daemon from starting: a host file the settings refuse is still refused at the next start, and anything else may be gone by then, so it is restarted. */
export const startExitCode = (error: unknown): number => error instanceof TicketSettingsRefusal ? REFUSED_EXIT : FAILED_EXIT;

/** Ends the process with the refusal's status when `server` cannot listen on `port`, saying so through `say`. Call it before `listen`. */
export function refuseOnListenFailure(server: Server, port: number, say: (line: string) => void): void {
  onListenFailure(server, (error) => {
    say(`cannot listen on 127.0.0.1:${port}: ${error.message}`);
    process.exit(REFUSED_EXIT);
  });
}

/** Calls `failed` with the error that stops `server` from listening. Once `server` listens this handler is gone, so a later error of it is a crash and not a failed start. Call it before `listen`. */
export function onListenFailure(server: Server, failed: (error: Error) => void): void {
  server.once("error", failed);
  server.once("listening", () => server.off("error", failed));
}
