/** Whether the repair of the failing rows only says what it would repair (`dryRun`). */
export type RepairFailingRowsOptions = { dryRun: boolean };
/** The options of `atomaut doctor`, as given. */
export type DoctorOptions = Partial<Record<"fix" | "dry-run" | "instructions" | "json", boolean>>;
