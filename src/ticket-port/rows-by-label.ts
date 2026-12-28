import { delegates } from "../plugins/rows.ts";
export type { ClaimedRow, LabelledRead } from "../plugins/contracts/code-host-rows.ts";

export const { forgetRefusedReads, isRowsByLabelRead, readUnlessRefused, readRowsByLabel, readClaimedRows } = delegates("forgetRefusedReads", "isRowsByLabelRead", "readUnlessRefused", "readRowsByLabel", "readClaimedRows");
