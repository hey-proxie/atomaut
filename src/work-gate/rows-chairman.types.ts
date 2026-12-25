import type { subjectRef } from "../review/review-attribution.ts";

/** A labelled row with the two times `chairmanAnsweredOrders` compares: when the label was last applied, and the chairman's last event. */
export type AnsweredRow = { repoKey: Parameters<typeof subjectRef>[0]; number: number; labelledAt: string | null; chairmanEventAt: string | null; };

/** One order to `ceo` for a `needs:chairman` row the chairman has acted on since the label was applied. */
export type ChairmanAnsweredOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };
