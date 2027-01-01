/** The split is fixed by the ticket's key, so a case captured again lands where it was: about a third of the cases are held out. */
import { createHash } from "node:crypto";

import type { Split } from "./case.types.ts";

export const splitOf = (key: string): Split => (createHash("sha256").update(key).digest().readUInt32BE(0) % 3 === 0 ? "holdout" : "development");
