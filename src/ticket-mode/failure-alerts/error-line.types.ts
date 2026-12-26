import type { ErrorCode } from "./error-line.ts";

/** What a failure line is filed under: its code, and the ticket and the run it is about, when it has them. */
export type ErrorTags = Readonly<{ code: ErrorCode; ticket?: string; run?: string }>;
