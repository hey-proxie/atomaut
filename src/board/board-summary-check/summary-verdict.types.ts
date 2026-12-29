import type { RemoteSummary } from "./verdict.types.ts";

/** The summary's check as the working tree and `origin/main` have it, for one edition's day. */
export type SummaryVerdictInput = {
  day: string; present: boolean; localText: string; remote: RemoteSummary;
};

/** The summary's check once `origin/main` is known to carry one, with the same reads as the verdict. */
export type SummaryOnMainInput = {
  day: string; present: boolean; localText: string; remote: RemoteSummary;
};
