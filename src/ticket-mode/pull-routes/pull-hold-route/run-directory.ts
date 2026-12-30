/** Where a ticket's run keeps its files, under the board's state directory. */

import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";

export const directoryOf = (stateDirectory: string, key: string): string => ticketDirectory({ stateDir: stateDirectory } as Parameters<typeof ticketDirectory>[0], key);
