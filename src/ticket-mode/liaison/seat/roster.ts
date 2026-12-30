/** module: where the roster the tool ships for a ticket-only host is */
import { fileURLToPath } from "node:url";

/** The roster the tool ships for a ticket-only host, and the brief it names, in the liaison's folder. */
export const LIAISON_ROSTER = fileURLToPath(new URL("../sessions.json", import.meta.url));
