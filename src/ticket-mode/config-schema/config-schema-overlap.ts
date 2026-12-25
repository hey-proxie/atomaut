// @ts-check
/**
 * The settings rows of what a queued run waits for on overlap, in the order `config-schema.ts` lists them: the reservation (A11-556) and the paths that never hold a run (HEY-319).
 */
import type { SchemaEntry } from "./config-schema.types.ts";

const HOST = "host.json" as const;

/** The rows of the overlap settings, spread into the schema where the `tickets` block's other rows are. */
export const OVERLAP_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.overlapReserveMinutes", file: HOST, group: "Workers", type: "whole number of minutes", absent: "default", default: "30",
    explanation: "How long a queued run may wait on the files another run holds before it holds a reservation (A11-556) on the files it has waited on in that wait (HEY-297). While it holds one, no newer queued run that touches one of them starts ahead of it, so a run that waits cannot be overtaken again and again by newer runs. Runs already at work are not stopped, and a run that touches none of its files is not held. The card of the held run says \"Reserved by <key> since <time> UTC\", and Start anyway passes it.", breaks: "Not a whole number of 1 or more refuses the board's start, naming the setting. Too low reserves for runs that have barely waited and holds newer runs back; too high lets newer runs overtake a waiting one for longer.", edit: { editable: true, input: "number", applies: "board" } },
  { key: "tickets.neverHold", file: HOST, group: "Workers", type: "list of paths", absent: "default", default: "[]",
    explanation: "The paths that never hold a run (HEY-319), such as [\"middleware/results/**\"] for a folder every ticket writes files of its own into. A path or folder claim under one of them holds no run, is reserved by none and is not shown to a planner; a run whose known files all match claims nothing, and not its whole repository. A wider claim, such as middleware/, still holds. Each entry is one file or \"<folder>/**\", for every repository, or \"<repo>:\" before it for one clone.", breaks: "Not a list, another glob, an absolute path, a \"..\" segment, a trailing \"/\", an empty string or a repository that clones does not name is refused by name. Too wide an entry lets two runs change the same file, so the later pull request has a conflict to resolve.", edit: { editable: true, input: "json", applies: "board" } },
];
