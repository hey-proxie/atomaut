import type { EditionSummary } from "./index.types.ts";

/** What the late edition's refusal is judged on: the summary, the time it says it was written, whether today's edition exists, and London's clock. */
export type LateEditionRefusalInput = { summary: EditionSummary | null | undefined; stated: string | null; editionExists: boolean; londonNow: string; };
