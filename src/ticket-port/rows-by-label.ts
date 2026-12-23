import { delegates } from "../plugins/rows.ts";
export type { LabelledRead, ClaimedRow } from "../plugins/contracts/code-host-rows.ts";

export const { forgetRefusedReads, isRowsByLabelRead, readUnlessRefused, readRowsByLabel, readClaimedRows } = delegates("forgetRefusedReads", "isRowsByLabelRead", "readUnlessRefused", "readRowsByLabel", "readClaimedRows");
