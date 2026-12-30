import type { LogLine } from "../index.types.ts";

/** Each effect may be async and may throw; a refusal is the effect's own to name. */
export type Effects = { comment: (body: string) => void | Promise<void>; order: (text: string) => void | Promise<void>; log: LogLine };
