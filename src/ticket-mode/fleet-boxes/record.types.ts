/** Why a box is listed: the control plane cannot reach it, or it is ready but off the fleet's build. */
export type BoxCondition = "unreachable" | "off-build";

/** What a check of the control plane's other than its build sweep found: the check's name and its own words. */
export type CheckFinding = Readonly<{ check: string; reason: string }>;

/** One box the record lists: its name, why, and since when (ms). `finding` is there when a check other than the build sweep listed it, since `off-build` is then only the nearest condition the record has. */
export type BoxAlert = Readonly<{ box: string; condition: BoxCondition; since: number; finding?: CheckFinding }>;

/** What a read of the record found: the entries that read, and a line naming each that was malformed. */
export type BoxRecord = Readonly<{ alerts: readonly BoxAlert[]; skipped: readonly string[] }>;
