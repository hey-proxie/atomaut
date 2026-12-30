/** The answer of a program that succeeded and printed nothing. */

import type { RunResult } from "../../service.ts";

export const OK: RunResult = { status: 0, stdout: "", stderr: "" };
