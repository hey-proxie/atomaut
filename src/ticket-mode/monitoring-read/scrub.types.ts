import type { Row, Series } from "../../monitoring/read-door/door.types.ts";

/** A lines or figures answer, as far as the board's check reads it. */
export type ReadBody = Readonly<{ lines?: Row[]; series?: Series[]; hidden?: number }>;
