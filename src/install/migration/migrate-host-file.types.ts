import type { Install } from "../tool-copy/tool-migrate.types.ts";
import type { Warn } from "./index.types.ts";

/** The install whose host file is migrated, and where a warning goes. */
export type HostFileMigration = Pick<Install, "home" | "tool" | "hostPath" | "env"> & { warn: Warn };

/** Where the program's lines and warnings go. */
export type MigrateHostFileOptions = { out?: Pick<Console, "log" | "error"> };

/** Where one line of the program goes, in a test. */
export type SayLine = (line: string) => void;
