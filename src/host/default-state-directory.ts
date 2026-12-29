/**
 * The state directory of a host that declares no `stateDir`: the one spelling of it, for ticket mode and for `stateEntryPath` alike (HEY-569). A leaf, so both can import it.
 */
import { join } from "node:path";

/** The state directory of a host file that names none, under `home`. */
export const defaultStateDirectory = (home: string): string => join(home, ".local", "state", "atomaut");
