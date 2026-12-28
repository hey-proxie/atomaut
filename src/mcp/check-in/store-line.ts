// @ts-check
/** `check_in`'s line for a container of the store that restarted or was killed for memory (HEY-511): said once, when the board found it inside the check-in's window. PURE. */
import type { CheckIn } from "./check-in-record.types.ts";

export const storeLines = ({ attention, since }: CheckIn): string[] =>
  (attention?.items ?? [])
    .filter((item) => item.kind === "store-restarted" && item.since !== null && item.since >= since)
    .map((item) => `Store: ${item.reason}`);
