import { projectRootOrRefuse, TicketOnlyHostRefusal } from "../lib/state-files/settings-root.ts";
import { HOME_SETTINGS } from "../project/project-config.ts";
import { EXIT } from "./reads/read-memo-and-exit.ts";

/**
 * A ticket-only host has no project to ask about, so the gate refuses before it starts a program or writes a file (HEY-488).
 * It exits `CANNOT_ASK` rather than throwing, because Node exits 1 on a throw and `work-tick` reads 1 from the gate as "there is work".
 */
export function refuseTicketOnlyHost(): void {
  try {
    projectRootOrRefuse(HOME_SETTINGS, "`work:gate` (the project's pull requests and rows)");
  } catch (error) {
    exitOnRefusal(error);
  }
}

/**
 * Prints a ticket-only host's refusal and exits `CANNOT_ASK`; any other error is thrown on.
 *
 * @param error what asking for the project root threw
 */
function exitOnRefusal(error: unknown): never {
  if (!(error instanceof TicketOnlyHostRefusal)) throw error;
  process.stderr.write(`${error.name}: ${error.message}\n`);
  process.exit(EXIT.CANNOT_ASK);
}
