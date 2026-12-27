// @ts-check
import type { EndedDeferral } from "./deferral-log.types.ts";

/** The log's file name, beside `wake-deferred`. */
export const DEFERRAL_LOG_FILE = "wake-deferral-log";

/**
 * The log's lines. A line that does not parse THROWS, as `readDeferralHistory` does: a span read wrong is a wait drawn wrong, and a skipped line would be a wait that never happened.
 * @param text the log's whole content
 * @param source the file the text came from, for the error message
 */
export function parseDeferralLog(text: string, source: string = DEFERRAL_LOG_FILE): EndedDeferral[] {
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const [key, start, end, how, ...extra] = line.split("\t");
    const isMalformedLine = !key || !/^\d+$/.test(start ?? "") || !/^\d+$/.test(end ?? "") || (how !== "delivered" && how !== "gone") || extra.length > 0 || Number(end) < Number(start);
    if (isMalformedLine) {
      throw new Error(String.raw`${source} has a line that is not "<causeKey>\t<startMs>\t<endMs>\t<delivered|gone>": ${line.slice(0, 120)}`);
    }
    return { key, startMs: Number(start), endMs: Number(end), how };
  });
}
