import type { VerdictRef } from "./index.types.ts";

/** The reviewer's verdict file reader, which the record tests spy on. */
export type VerdictFileReader = { verdictFileOf: (ref: VerdictRef) => string | null | Promise<string | null> };

/** A host whose comment method may be taken away, as the record tests do for a host that cannot comment. */
export type CommentlessHost = { commentOnPull?: unknown };
