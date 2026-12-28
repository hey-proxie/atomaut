import type { readFileSync } from "node:fs";

import type { processState } from "../routes/triage-provider.ts";

/** The seams the outside-arming switch is read through; a test replaces them. */
export type OutsideArmReaders = { read?: typeof readFileSync; diagnostic?: (line: string) => void; state?: typeof processState; };
