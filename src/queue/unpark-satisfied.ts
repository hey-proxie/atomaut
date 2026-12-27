// @ts-check

/** The machinery flag that turns the other-tracker pass on. Its ONLY home is the `rows.autoUnpark` record in `machinery-canary.json` (default OFF): a `rows.autoUnpark` key in a project's `project.json` is never read, so setting it there does nothing. Off reads and writes nothing for another tracker's rows; the home pass is not behind it. */
export const AUTO_UNPARK_FLAG = "rows.autoUnpark";
