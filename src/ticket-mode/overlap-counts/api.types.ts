import type { cutListNote, heldClaims, overlapHits, overlapHolders, overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import type { fileWaits, reservedBy, waitedFiles } from "../board-view/file-holds/overlap-reserve.ts";
import type { overlapStackOf } from "../board-view/file-holds/overlap-stack.ts";
import type { waitCycles } from "../board-view/waits/wait-cycles.ts";
import type { waitersOn } from "../board-view/waits-on.ts";
import type { nextStarts } from "../queue-store/queue/starts.ts";

/** The functions of a checkout that ask which runs wait for the same files. */
export type OverlapApi = Readonly<{
  overlapHits: typeof overlapHits;
  overlapHolders: typeof overlapHolders;
  overlapWait: typeof overlapWait;
  heldClaims: typeof heldClaims;
  cutListNote: typeof cutListNote;
  fileWaits: typeof fileWaits;
  reservedBy: typeof reservedBy;
  waitedFiles: typeof waitedFiles;
  overlapStackOf: typeof overlapStackOf;
  waitCycles: typeof waitCycles;
  waitersOn: typeof waitersOn;
  nextStarts: typeof nextStarts;
}>;
