/**
 * module: how `ticket:serve` and `ticket:ui` refuse to start (HEY-123) -- a host file the settings refuse, or a port that cannot be listened on, exits 2, which their service manager does not restart
 */
import type { Server } from "node:net";
import { REFUSED_EXIT } from "../install/refused-exit.ts";
import { TicketSettingsRefusal } from "./settings-refusal.ts";

const FAILED_EXIT = 1;

/** The exit status for `error`, which stopped a daemon from starting: a host file the settings refuse is still refused at the next start, and anything else may be gone by then, so it is restarted. */
export const startExitCode = (error: unknown): number => error instanceof TicketSettingsRefusal ? REFUSED_EXIT : FAILED_EXIT;

/** Ends the process with the refusal's status when `server` cannot listen on `port`, saying so through `say`. Once `server` listens, its errors are a crash again. Call it before `listen`. */
export function refuseIfUnlistenable(server: Server, port: number, say: (line: string) => void): void {
  const refuse = (error: Error) => {
    say(`cannot listen on 127.0.0.1:${port}: ${error.message}`);
    process.exit(REFUSED_EXIT);
  };
  server.once("error", refuse);
  server.once("listening", () => server.off("error", refuse));
}
