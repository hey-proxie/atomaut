import type { Repair } from "../../../plugins/manifest.ts";

/**
 * The shape of a doctor row, as the report and its readers see it.
 */

/**
 * One row of the report. `section` heads the rows of one atomaut plugin (A11-163): consecutive rows with the same section are printed under it, indented, so each plugin has a
 * section of its own. A row with no section is a machine check. A `warning` row (A11-184) is `ok`, so the exit code and every reader of `ok` are unchanged; the report prints it as `WARN`
 * with its fix, for something to do at a person's moment that is not broken. A failing or warning row may carry its fix as a `repair` (A11-500), which `doctor --fix` and the update run, unless it names an item of the
 * escalation list. `at` is when the latest thing that failed a row ended, for a row that looks back over time (HEY-28). A row leaves this process only as `{ name, ok, detail }` or with its repair dropped (`host-doctor.ts`, `plugins-api.ts`).
 */
export type Check = Readonly<{ name: string; ok: boolean; detail: string; fix: string | null; section?: string; warning?: true; repair?: Repair; at?: number }>;
