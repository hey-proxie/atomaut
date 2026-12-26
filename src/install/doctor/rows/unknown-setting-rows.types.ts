import type { Check } from "./check-row.types.ts";

/** The row of a setting that no installed version knows: a failure, or a warning when the host file is of a newer format. */
export type UnnamedSettingRow = (name: string) => Check;
