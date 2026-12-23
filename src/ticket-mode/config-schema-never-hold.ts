// @ts-check
/**
 * The settings row of `tickets.neverHold` (HEY-319), listed by `config-schema.ts` beside the other overlap setting.
 */
import type { SchemaEntry } from "./config-schema.ts";

/** The row of the paths that never hold a run, spread into the schema. */
export const NEVER_HOLD_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.neverHold", file: "host.json", group: "Workers", type: "list of paths", absent: "default", default: "[]",
    explanation: "The paths that never hold a run (HEY-319), such as [\"middleware/results/**\"] for a folder every ticket writes files of its own into. A path or folder claim under one of them holds no run, is reserved by none and is not shown to a planner; a run whose known files all match claims nothing, and not its whole repository. A wider claim, such as middleware/, still holds. Each entry is one file or \"<folder>/**\", for every repository, or \"<repo>:\" before it for one clone.", breaks: "Not a list, another glob, an absolute path, a \"..\" segment, a trailing \"/\", an empty string or a repository that clones does not name is refused by name. Too wide an entry lets two runs change the same file, so the later pull request has a conflict to resolve.", edit: { editable: true, input: "json", applies: "board" } },
];
