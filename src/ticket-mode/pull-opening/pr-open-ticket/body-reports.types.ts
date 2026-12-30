import type { Keywords } from "../../../plugins/contracts/tracker-records.types.ts";

/** Whether a pre-PR review is recorded in a pull request body, with the lines it prints. */
export type PreReviewReport = { ok: boolean; lines: string[] };

/** What the pull request body reports are made from: the pre-PR review skill, the tracker's two words, and whether the acceptance report is listed. */
export type BodyReportsOptions = { prReview: string | null; keywords: Keywords; acceptance?: boolean };
