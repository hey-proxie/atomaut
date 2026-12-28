// @ts-check
/** The status line a run's settings name (HEY-497): the script that keeps what Claude Code says of the allowance in the run's own folder. */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { singleQuoted } from "../../lib/text/single-quoted.ts";
import type { StatusLineSetting } from "./reading.types.ts";

/** The file of a run's folder that holds the newest text of its status line that says the allowance. */
export const LIMITS_FILE = "claude-limits.json";

/** The file beside it that holds when the script last wrote, which it goes by to write at most once a minute. */
export const LIMITS_STAMP = `${LIMITS_FILE}.at`;

const SCRIPT = fileURLToPath(new URL("./status-line.sh", import.meta.url));

/** The `statusLine` of the settings of a run whose folder is `directory`. PURE. */
export const statusLineSetting = (directory: string): StatusLineSetting => ({ type: "command", command: `sh ${singleQuoted(SCRIPT)} ${singleQuoted(join(directory, LIMITS_FILE))}` });
